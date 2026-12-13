<%@ WebHandler Language="C#" Class="AuthApi" %>

using System;
using System.Collections.Generic;
using System.Data;
using System.Data.SqlClient;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web;
using System.Web.Script.Serialization;

// Optional e-mail-link sign-in of run-balkan.com on its own origin: /auth-api.ashx/<endpoint>
//   POST login {email, lang, returnTo}  sends a one-time link by e-mail
//   POST confirm {token}                exchanges the link token for a session (cookies rbSession, rbAuth)
//   GET me                              the e-mail of the signed-in visitor
//   POST logout                         ends the session
//   GET favorites[?from=yyyy-MM-dd]     ids of the starred competitions of the visitor
//   POST favorite {competitionId, favorite}  stars or unstars a competition
//   GET feed                            the calendar feed (ICS) of the visitor: {url, createdAt, lastFetchedAt}
//   POST feed {action: create|delete}   creates the feed (or replaces its token) / turns it off
// The host has no URL Rewrite, hence PathInfo. Data: schema auth of the Trcara database (Trcara/db/006_Auth.sql).
// Only SHA-256 hashes of the tokens are stored (the one exception is the calendar feed token, kept as is on
// purpose, see Trcara db/008_CalendarFeed.sql). The session cookie rbSession is HttpOnly; rbAuth=1 is a readable
// marker for the menu (it grants nothing). Like the other handlers it avoids Request.Form / QueryString / Cookies,
// so ASP.NET request validation cannot throw.
public class AuthApi : IHttpHandler
{
    // Settings kept only on the host as JSON; IIS blocks App_Data as a hidden segment.
    // The same small reader is in races-api.ashx on purpose: a compile error must not take down every handler.
    private const string ConfigFile = "~/App_Data/run-balkan.config.json";
    private const string ErrorLogFile = "~/App_Data/auth-errors.log";
    private const int MaxErrorLogBytes = 1048576;
    private const int MaxBodyBytes = 4096;
    private const string SessionCookie = "rbSession";
    private const string MarkerCookie = "rbAuth";
    // 400 days, the longest lifetime browsers keep.
    private const int CookieMaxAgeSeconds = 34560000;
    private const int LoginMinutes = 30;
    private const int MaxEmailLength = 254;
    private const int MaxReturnToLength = 2000;
    private const int SmtpTimeoutMs = 20000;

    private static readonly Regex EmailPattern = new Regex(@"^[^@\s]+@[^@\s]+\.[^@\s]+$", RegexOptions.CultureInvariant);
    private static readonly Regex TokenPattern = new Regex("^[A-Za-z0-9_-]{43}$", RegexOptions.CultureInvariant);

    public bool IsReusable { get { return true; } }

    private class MailSettings
    {
        public string Host;
        public int Port;
        public bool EnableSsl;
        public string User;
        public string Password;
        public string From;
        public string PickupDirectory;
    }

    private class Settings
    {
        public string ConnectionString;
        public string SiteUrl;
        public MailSettings Mail;
    }

    public void ProcessRequest(HttpContext context)
    {
        HttpRequest request = context.Request;

        // Otherwise IIS replaces the API's 4xx/5xx JSON with its own error page.
        context.Response.TrySkipIisCustomErrors = true;
        context.Response.Cache.SetNoStore();

        string endpoint = request.PathInfo.TrimStart('/');
        try
        {
            if (request.HttpMethod == "GET" && endpoint == "me")
            {
                GetMe(context);
            }
            else if (request.HttpMethod == "GET" && endpoint == "favorites")
            {
                GetFavorites(context);
            }
            else if (request.HttpMethod == "GET" && endpoint == "feed")
            {
                GetFeed(context);
            }
            else if (request.HttpMethod == "POST" && (endpoint == "login" || endpoint == "confirm" || endpoint == "logout"
                || endpoint == "favorite" || endpoint == "feed"))
            {
                HandlePost(context, endpoint);
            }
            else
            {
                WriteError(context, 404, "Not found.");
            }
        }
        catch (Exception ex)
        {
            LogError(context, endpoint, ex);
            context.Response.ClearContent();
            WriteError(context, 500, "Server error.");
        }
    }

    private void HandlePost(HttpContext context, string endpoint)
    {
        // SameSite=Lax keeps the cookies off a cross-site POST, but the browser still applies the Set-Cookie
        // of its answer, so a foreign form could sign the visitor in as someone else.
        if (!IsSameSite(context.Request))
        {
            WriteError(context, 403, "Cross-site request.");
            return;
        }
        string contentType = context.Request.ContentType;
        if (contentType == null || !contentType.StartsWith("application/json", StringComparison.OrdinalIgnoreCase))
        {
            WriteError(context, 415, "The body must be JSON.");
            return;
        }
        if (context.Request.ContentLength > MaxBodyBytes)
        {
            WriteError(context, 413, "Request body is too large.");
            return;
        }
        byte[] bytes = ReadBody(context.Request.InputStream);
        if (bytes == null)
        {
            WriteError(context, 413, "Request body is too large.");
            return;
        }

        Dictionary<string, object> body = null;
        try
        {
            body = new JavaScriptSerializer().DeserializeObject(Encoding.UTF8.GetString(bytes)) as Dictionary<string, object>;
        }
        catch (ArgumentException)
        {
        }
        catch (InvalidOperationException)
        {
        }
        if (body == null)
        {
            WriteError(context, 400, "The body must be a JSON object.");
            return;
        }

        switch (endpoint)
        {
            case "login":
                Login(context, body);
                break;
            case "confirm":
                Confirm(context, body);
                break;
            case "favorite":
                SetFavorite(context, body);
                break;
            case "feed":
                PostFeed(context, body);
                break;
            default:
                Logout(context);
                break;
        }
    }

    private void Login(HttpContext context, Dictionary<string, object> body)
    {
        string email = (GetString(body, "email") ?? "").Trim().ToLowerInvariant();
        if (email.Length == 0 || email.Length > MaxEmailLength || !EmailPattern.IsMatch(email) || !IsMailAddress(email))
        {
            WriteError(context, 400, "E-mail is not valid.");
            return;
        }
        string lang = GetString(body, "lang");
        if (lang != "en" && lang != "sr" && lang != "ru")
        {
            lang = "en";
        }
        string returnTo = GetString(body, "returnTo");
        if (!IsLocalPath(returnTo))
        {
            returnTo = null;
        }

        Settings settings = LoadSettings(context);
        string token = NewToken();
        string ip = CutOrNull(context.Request.UserHostAddress, 45);

        bool stored;
        int retryAfterSeconds = 0;
        using (SqlConnection connection = OpenConnection(settings))
        using (SqlCommand command = CreateProcedure(connection, "auth.sp_RequestLogin"))
        {
            command.Parameters.Add("@Email", SqlDbType.NVarChar, MaxEmailLength).Value = email;
            command.Parameters.Add("@TokenHash", SqlDbType.Binary, 32).Value = HashToken(token);
            command.Parameters.Add("@Lang", SqlDbType.VarChar, 2).Value = lang;
            command.Parameters.Add("@ReturnTo", SqlDbType.NVarChar, MaxReturnToLength).Value = (object)returnTo ?? DBNull.Value;
            command.Parameters.Add("@RequestIp", SqlDbType.VarChar, 45).Value = (object)ip ?? DBNull.Value;
            command.Parameters.Add("@ExpiresAt", SqlDbType.DateTime2).Value = DateTime.UtcNow.AddMinutes(LoginMinutes);
            SqlParameter storedParameter = command.Parameters.Add("@Stored", SqlDbType.Bit);
            storedParameter.Direction = ParameterDirection.Output;
            SqlParameter retryParameter = command.Parameters.Add("@RetryAfterSeconds", SqlDbType.Int);
            retryParameter.Direction = ParameterDirection.Output;
            command.ExecuteNonQuery();
            stored = (bool)storedParameter.Value;
            if (retryParameter.Value != DBNull.Value)
            {
                retryAfterSeconds = Math.Max(1, (int)retryParameter.Value);
            }
        }

        if (!stored)
        {
            // Too many unused links for this address (or from this IP) in the last hour: the page tells how long to wait.
            int minutes = (retryAfterSeconds + 59) / 60;
            context.Response.AppendHeader("Retry-After", retryAfterSeconds.ToString(CultureInfo.InvariantCulture));
            Dictionary<string, object> limited = new Dictionary<string, object>();
            limited["error"] = "Too many sign-in attempts. Try again in " + minutes.ToString(CultureInfo.InvariantCulture) + " min.";
            limited["retryAfterMinutes"] = Math.Max(1, minutes);
            WriteJson(context, 429, limited);
            return;
        }

        SendLoginMail(settings, email, lang, token);
        Dictionary<string, object> ok = new Dictionary<string, object>();
        ok["ok"] = true;
        WriteJson(context, 200, ok);
    }

    private void Confirm(HttpContext context, Dictionary<string, object> body)
    {
        string token = GetString(body, "token");
        if (token == null || !TokenPattern.IsMatch(token))
        {
            WriteError(context, 400, "The link is not valid or has expired.");
            return;
        }

        Settings settings = LoadSettings(context);
        string sessionToken = NewToken();
        string email = null;
        string returnTo = null;
        using (SqlConnection connection = OpenConnection(settings))
        using (SqlCommand command = CreateProcedure(connection, "auth.sp_ConsumeLogin"))
        {
            command.Parameters.Add("@TokenHash", SqlDbType.Binary, 32).Value = HashToken(token);
            command.Parameters.Add("@SessionHash", SqlDbType.Binary, 32).Value = HashToken(sessionToken);
            command.Parameters.Add("@SessionExpiresAt", SqlDbType.DateTime2).Value = DateTime.UtcNow.AddSeconds(CookieMaxAgeSeconds);
            string userAgent = CutOrNull(context.Request.UserAgent, 300);
            command.Parameters.Add("@UserAgent", SqlDbType.NVarChar, 300).Value = (object)userAgent ?? DBNull.Value;
            using (SqlDataReader reader = command.ExecuteReader())
            {
                if (reader.Read())
                {
                    email = (string)reader["Email"];
                    returnTo = reader["ReturnTo"] as string;
                }
            }
        }

        if (email == null)
        {
            WriteError(context, 400, "The link is not valid or has expired.");
            return;
        }

        SetSessionCookies(context, sessionToken);
        Dictionary<string, object> result = new Dictionary<string, object>();
        result["email"] = email;
        // Stored values were checked on the way in; checked again because the answer decides where the page goes.
        result["returnTo"] = IsLocalPath(returnTo) ? returnTo : null;
        WriteJson(context, 200, result);
    }

    private void GetMe(HttpContext context)
    {
        Dictionary<string, string> cookies = ParseCookies(context.Request.Headers["Cookie"]);
        string sessionToken;
        bool hadCookies = cookies.ContainsKey(SessionCookie) || cookies.ContainsKey(MarkerCookie);

        string email = null;
        bool extended = false;
        if (cookies.TryGetValue(SessionCookie, out sessionToken) && TokenPattern.IsMatch(sessionToken))
        {
            Settings settings = LoadSettings(context);
            using (SqlConnection connection = OpenConnection(settings))
            using (SqlCommand command = CreateProcedure(connection, "auth.sp_GetSession"))
            {
                command.Parameters.Add("@TokenHash", SqlDbType.Binary, 32).Value = HashToken(sessionToken);
                command.Parameters.Add("@NewExpiresAt", SqlDbType.DateTime2).Value = DateTime.UtcNow.AddSeconds(CookieMaxAgeSeconds);
                using (SqlDataReader reader = command.ExecuteReader())
                {
                    if (reader.Read())
                    {
                        email = (string)reader["Email"];
                        extended = (bool)reader["Extended"];
                    }
                }
            }
        }

        Dictionary<string, object> result = new Dictionary<string, object>();
        if (email != null)
        {
            if (extended || !cookies.ContainsKey(MarkerCookie))
            {
                // Sliding lifetime: the cookies live 400 days from the last extension (at most once a day).
                SetSessionCookies(context, sessionToken);
            }
            result["email"] = email;
        }
        else
        {
            if (hadCookies)
            {
                ClearSessionCookies(context);
            }
            result["user"] = null;
        }
        WriteJson(context, 200, result);
    }

    // GET favorites[?from=yyyy-MM-dd]: ids of the starred published competitions (a starred Duplicate shows as its
    // master); without "from" all of them. Without a live session the answer is {user: null}, like "me".
    private void GetFavorites(HttpContext context)
    {
        // Request.QueryString is avoided on purpose: ASP.NET request validation cannot throw.
        System.Collections.Specialized.NameValueCollection query = HttpUtility.ParseQueryString(context.Request.Url.Query);
        DateTime fromDate = DateTime.MinValue;
        string from = query["from"];
        bool hasFrom = !string.IsNullOrWhiteSpace(from);
        if (hasFrom && !DateTime.TryParseExact(from, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out fromDate))
        {
            WriteError(context, 400, "Parameter 'from' must be a date in yyyy-MM-dd format.");
            return;
        }

        Dictionary<string, string> cookies = ParseCookies(context.Request.Headers["Cookie"]);
        string sessionToken;
        bool hasSession = false;
        bool hasCalendarFeed = false;
        List<int> ids = new List<int>();
        if (cookies.TryGetValue(SessionCookie, out sessionToken) && TokenPattern.IsMatch(sessionToken))
        {
            Settings settings = LoadSettings(context);
            using (SqlConnection connection = OpenConnection(settings))
            using (SqlCommand command = CreateProcedure(connection, "dbo.sp_GetFavorites"))
            {
                command.Parameters.Add("@SessionHash", SqlDbType.Binary, 32).Value = HashToken(sessionToken);
                command.Parameters.Add("@From", SqlDbType.Date).Value = hasFrom ? (object)fromDate : DBNull.Value;
                SqlParameter hasSessionParameter = command.Parameters.Add("@HasSession", SqlDbType.Bit);
                hasSessionParameter.Direction = ParameterDirection.Output;
                SqlParameter hasFeedParameter = command.Parameters.Add("@HasCalendarFeed", SqlDbType.Bit);
                hasFeedParameter.Direction = ParameterDirection.Output;
                using (SqlDataReader reader = command.ExecuteReader())
                {
                    while (reader.Read())
                    {
                        ids.Add((int)reader["Id"]);
                    }
                }
                // Output parameters are filled only after the reader is closed.
                hasSession = hasSessionParameter.Value != DBNull.Value && (bool)hasSessionParameter.Value;
                hasCalendarFeed = hasFeedParameter.Value != DBNull.Value && (bool)hasFeedParameter.Value;
            }
        }

        Dictionary<string, object> result = new Dictionary<string, object>();
        if (hasSession)
        {
            result["ids"] = ids;
            result["calendarFeed"] = hasCalendarFeed;
        }
        else
        {
            if (cookies.ContainsKey(SessionCookie) || cookies.ContainsKey(MarkerCookie))
            {
                ClearSessionCookies(context);
            }
            result["user"] = null;
        }
        WriteJson(context, 200, result);
    }

    // POST favorite {competitionId, favorite}: stars or unstars a competition. Idempotent. 401 without a live
    // session, 404 when starring a competition that does not exist or is not published (unstarring never fails).
    private void SetFavorite(HttpContext context, Dictionary<string, object> body)
    {
        object idValue;
        object favoriteValue;
        if (!body.TryGetValue("competitionId", out idValue) || !(idValue is int) || (int)idValue <= 0
            || !body.TryGetValue("favorite", out favoriteValue) || !(favoriteValue is bool))
        {
            WriteError(context, 400, "Expected {competitionId: positive integer, favorite: boolean}.");
            return;
        }

        Dictionary<string, string> cookies = ParseCookies(context.Request.Headers["Cookie"]);
        string sessionToken;
        int result = 1;
        if (cookies.TryGetValue(SessionCookie, out sessionToken) && TokenPattern.IsMatch(sessionToken))
        {
            Settings settings = LoadSettings(context);
            using (SqlConnection connection = OpenConnection(settings))
            using (SqlCommand command = CreateProcedure(connection, "dbo.sp_SetFavorite"))
            {
                command.Parameters.Add("@SessionHash", SqlDbType.Binary, 32).Value = HashToken(sessionToken);
                command.Parameters.Add("@CompetitionId", SqlDbType.Int).Value = (int)idValue;
                command.Parameters.Add("@Favorite", SqlDbType.Bit).Value = (bool)favoriteValue;
                SqlParameter resultParameter = command.Parameters.Add("@Result", SqlDbType.Int);
                resultParameter.Direction = ParameterDirection.Output;
                command.ExecuteNonQuery();
                result = (int)resultParameter.Value;
            }
        }

        if (result == 1)
        {
            if (cookies.ContainsKey(SessionCookie) || cookies.ContainsKey(MarkerCookie))
            {
                ClearSessionCookies(context);
            }
            WriteError(context, 401, "Not signed in.");
            return;
        }
        if (result == 2)
        {
            WriteError(context, 404, "Competition not found.");
            return;
        }
        Dictionary<string, object> ok = new Dictionary<string, object>();
        ok["ok"] = true;
        WriteJson(context, 200, ok);
    }

    // GET feed: the calendar feed (ICS) of the visitor as {url, createdAt, lastFetchedAt}, {url: null} when there
    // is none, {user: null} without a live session. The address contains the secret token of the feed
    // (public/calendar.ashx), so the answer is never cached (set for the whole handler).
    private void GetFeed(HttpContext context)
    {
        Dictionary<string, string> cookies = ParseCookies(context.Request.Headers["Cookie"]);
        string sessionToken;
        bool hasSession = false;
        string feedToken = null;
        object createdAt = null;
        object lastFetchedAt = null;
        Settings settings = null;
        if (cookies.TryGetValue(SessionCookie, out sessionToken) && TokenPattern.IsMatch(sessionToken))
        {
            settings = LoadSettings(context);
            using (SqlConnection connection = OpenConnection(settings))
            using (SqlCommand command = CreateProcedure(connection, "dbo.sp_GetCalendarFeedInfo"))
            {
                command.Parameters.Add("@SessionHash", SqlDbType.Binary, 32).Value = HashToken(sessionToken);
                SqlParameter hasSessionParameter = command.Parameters.Add("@HasSession", SqlDbType.Bit);
                hasSessionParameter.Direction = ParameterDirection.Output;
                using (SqlDataReader reader = command.ExecuteReader())
                {
                    if (reader.Read())
                    {
                        feedToken = (string)reader["Token"];
                        createdAt = FormatUtc(reader["CreatedAt"]);
                        lastFetchedAt = FormatUtc(reader["LastFetchedAt"]);
                    }
                }
                // Output parameters are filled only after the reader is closed.
                hasSession = hasSessionParameter.Value != DBNull.Value && (bool)hasSessionParameter.Value;
            }
        }

        Dictionary<string, object> result = new Dictionary<string, object>();
        if (!hasSession)
        {
            if (cookies.ContainsKey(SessionCookie) || cookies.ContainsKey(MarkerCookie))
            {
                ClearSessionCookies(context);
            }
            result["user"] = null;
        }
        else if (feedToken == null)
        {
            result["url"] = null;
        }
        else
        {
            result["url"] = FeedUrl(context, settings, feedToken);
            result["createdAt"] = createdAt;
            result["lastFetchedAt"] = lastFetchedAt;
        }
        WriteJson(context, 200, result);
    }

    // POST feed {action: "create" | "delete"}: "create" makes the feed or replaces its token (the old address stops
    // working at once) and answers {url}; "delete" turns it off and answers {ok: true}. 401 without a live session.
    private void PostFeed(HttpContext context, Dictionary<string, object> body)
    {
        string action = GetString(body, "action");
        if (action != "create" && action != "delete")
        {
            WriteError(context, 400, "Expected {action: \"create\" or \"delete\"}.");
            return;
        }

        Dictionary<string, string> cookies = ParseCookies(context.Request.Headers["Cookie"]);
        string sessionToken;
        int outcome = 1;
        string newToken = null;
        Settings settings = null;
        if (cookies.TryGetValue(SessionCookie, out sessionToken) && TokenPattern.IsMatch(sessionToken))
        {
            settings = LoadSettings(context);
            using (SqlConnection connection = OpenConnection(settings))
            using (SqlCommand command = CreateProcedure(connection, action == "create" ? "dbo.sp_CreateCalendarFeed" : "dbo.sp_DeleteCalendarFeed"))
            {
                command.Parameters.Add("@SessionHash", SqlDbType.Binary, 32).Value = HashToken(sessionToken);
                if (action == "create")
                {
                    newToken = NewToken();
                    command.Parameters.Add("@Token", SqlDbType.VarChar, 43).Value = newToken;
                }
                SqlParameter resultParameter = command.Parameters.Add("@Result", SqlDbType.Int);
                resultParameter.Direction = ParameterDirection.Output;
                command.ExecuteNonQuery();
                outcome = (int)resultParameter.Value;
            }
        }

        if (outcome != 0)
        {
            if (cookies.ContainsKey(SessionCookie) || cookies.ContainsKey(MarkerCookie))
            {
                ClearSessionCookies(context);
            }
            WriteError(context, 401, "Not signed in.");
            return;
        }

        Dictionary<string, object> result = new Dictionary<string, object>();
        if (action == "create")
        {
            result["url"] = FeedUrl(context, settings, newToken);
        }
        else
        {
            result["ok"] = true;
        }
        WriteJson(context, 200, result);
    }

    private static string FeedUrl(HttpContext context, Settings settings, string feedToken)
    {
        string siteUrl = string.IsNullOrEmpty(settings.SiteUrl)
            ? context.Request.Url.GetLeftPart(UriPartial.Authority)
            : settings.SiteUrl;
        return siteUrl.TrimEnd('/') + "/calendar.ashx/" + feedToken + ".ics";
    }

    private static string FormatUtc(object value)
    {
        return value == DBNull.Value
            ? null
            : DateTime.SpecifyKind((DateTime)value, DateTimeKind.Utc).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
    }

    private void Logout(HttpContext context)
    {
        Dictionary<string, string> cookies = ParseCookies(context.Request.Headers["Cookie"]);
        string sessionToken;
        if (cookies.TryGetValue(SessionCookie, out sessionToken) && TokenPattern.IsMatch(sessionToken))
        {
            Settings settings = LoadSettings(context);
            using (SqlConnection connection = OpenConnection(settings))
            using (SqlCommand command = CreateProcedure(connection, "auth.sp_Logout"))
            {
                command.Parameters.Add("@TokenHash", SqlDbType.Binary, 32).Value = HashToken(sessionToken);
                command.ExecuteNonQuery();
            }
        }
        ClearSessionCookies(context);
        Dictionary<string, object> ok = new Dictionary<string, object>();
        ok["ok"] = true;
        WriteJson(context, 200, ok);
    }

    // ---- mail ----

    private static void SendLoginMail(Settings settings, string email, string lang, string token)
    {
        string link = settings.SiteUrl.TrimEnd('/') + "/account.html#token=" + token;

        string subject;
        string intro;
        string action;
        string validity;
        string ignore;
        switch (lang)
        {
            case "sr":
                subject = "Prijava na Run-Balkan";
                intro = "Zatra\u017Eena je prijava na Run-Balkan sa ove adrese e-po\u0161te.";
                action = "Otvorite vezu da se prijavite:";
                validity = "Veza va\u017Ei " + LoginMinutes + " minuta i mo\u017Ee se iskoristiti samo jednom.";
                ignore = "Ako niste vi tra\u017Eili prijavu, ignori\u0161ite ovo pismo.";
                break;
            case "ru":
                subject = "\u0412\u0445\u043E\u0434 \u043D\u0430 Run-Balkan";
                intro = "\u0414\u043B\u044F \u044D\u0442\u043E\u0433\u043E \u0430\u0434\u0440\u0435\u0441\u0430 \u0437\u0430\u043F\u0440\u043E\u0448\u0435\u043D \u0432\u0445\u043E\u0434 \u043D\u0430 Run-Balkan.";
                action = "\u041E\u0442\u043A\u0440\u043E\u0439\u0442\u0435 \u0441\u0441\u044B\u043B\u043A\u0443, \u0447\u0442\u043E\u0431\u044B \u0432\u043E\u0439\u0442\u0438:";
                validity = "\u0421\u0441\u044B\u043B\u043A\u0430 \u0434\u0435\u0439\u0441\u0442\u0432\u0443\u0435\u0442 " + LoginMinutes + " \u043C\u0438\u043D\u0443\u0442 \u0438 \u0441\u0440\u0430\u0431\u0430\u0442\u044B\u0432\u0430\u0435\u0442 \u043E\u0434\u0438\u043D \u0440\u0430\u0437.";
                ignore = "\u0415\u0441\u043B\u0438 \u0432\u044B \u043D\u0435 \u0437\u0430\u043F\u0440\u0430\u0448\u0438\u0432\u0430\u043B\u0438 \u0432\u0445\u043E\u0434, \u043F\u0440\u043E\u0441\u0442\u043E \u043F\u0440\u043E\u0438\u0433\u043D\u043E\u0440\u0438\u0440\u0443\u0439\u0442\u0435 \u044D\u0442\u043E \u043F\u0438\u0441\u044C\u043C\u043E.";
                break;
            default:
                subject = "Sign in to Run-Balkan";
                intro = "A sign-in to Run-Balkan was requested for this e-mail address.";
                action = "Open the link to sign in:";
                validity = "The link is valid for " + LoginMinutes + " minutes and works once.";
                ignore = "If you did not request it, just ignore this e-mail.";
                break;
        }

        // Escapes in the strings above: the host may read this file as ANSI, so no literal non-ASCII characters.
        string text = intro + "\r\n\r\n" + action + "\r\n" + link + "\r\n\r\n" + validity + "\r\n" + ignore + "\r\n";
        string html = "<p>" + HtmlText(intro) + "</p>"
            + "<p>" + HtmlText(action) + "<br><a href=\"" + HtmlText(link) + "\">"
            + HtmlText(link) + "</a></p>"
            + "<p>" + HtmlText(validity) + "<br>" + HtmlText(ignore) + "</p>";

        MailSettings mail = settings.Mail;
        using (MailMessage message = new MailMessage())
        {
            message.From = new MailAddress(mail.From);
            message.To.Add(new MailAddress(email));
            message.Subject = subject;
            message.SubjectEncoding = Encoding.UTF8;
            message.BodyEncoding = Encoding.UTF8;
            message.Body = text;
            message.IsBodyHtml = false;
            message.AlternateViews.Add(AlternateView.CreateAlternateViewFromString(html, Encoding.UTF8, "text/html"));
            message.Headers.Add("Message-ID", "<" + Guid.NewGuid().ToString("N") + "@run-balkan.com>");

            using (SmtpClient client = new SmtpClient())
            {
                client.Timeout = SmtpTimeoutMs;
                if (!string.IsNullOrEmpty(mail.PickupDirectory))
                {
                    // Local development: the message is written as an .eml file instead of being sent.
                    Directory.CreateDirectory(mail.PickupDirectory);
                    client.DeliveryMethod = SmtpDeliveryMethod.SpecifiedPickupDirectory;
                    client.PickupDirectoryLocation = mail.PickupDirectory;
                }
                else
                {
                    client.DeliveryMethod = SmtpDeliveryMethod.Network;
                    client.Host = mail.Host;
                    client.Port = mail.Port;
                    client.EnableSsl = mail.EnableSsl;
                    client.UseDefaultCredentials = false;
                    client.Credentials = new NetworkCredential(mail.User, mail.Password);
                }
                client.Send(message);
            }
        }
    }

    // Only the characters that matter in HTML; letters stay as they are (HttpUtility.HtmlEncode turns every
    // non-ASCII letter into an entity).
    private static string HtmlText(string value)
    {
        return value.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace("\"", "&quot;");
    }

    // ---- settings and database ----

    private static Settings LoadSettings(HttpContext context)
    {
        string path = context.Server.MapPath(ConfigFile);
        if (!File.Exists(path))
        {
            throw new InvalidOperationException("App_Data/run-balkan.config.json is missing.");
        }
        object parsed = new JavaScriptSerializer().DeserializeObject(File.ReadAllText(path, Encoding.UTF8));
        Dictionary<string, object> config = parsed as Dictionary<string, object>;
        if (config == null)
        {
            throw new InvalidOperationException("App_Data/run-balkan.config.json is not a JSON object.");
        }

        Settings settings = new Settings();
        settings.ConnectionString = (GetString(config, "connectionString") ?? "").Trim();
        settings.SiteUrl = (GetString(config, "siteUrl") ?? "").Trim();
        if (settings.ConnectionString.Length == 0)
        {
            throw new InvalidOperationException("connectionString is missing or empty in App_Data/run-balkan.config.json.");
        }
        if (settings.SiteUrl.Length == 0)
        {
            throw new InvalidOperationException("siteUrl is missing or empty in App_Data/run-balkan.config.json.");
        }

        Dictionary<string, object> mailConfig = null;
        object mailValue;
        if (config.TryGetValue("mail", out mailValue))
        {
            mailConfig = mailValue as Dictionary<string, object>;
        }
        if (mailConfig == null)
        {
            throw new InvalidOperationException("mail is missing in App_Data/run-balkan.config.json.");
        }
        MailSettings mail = new MailSettings();
        mail.Host = GetString(mailConfig, "host");
        mail.User = GetString(mailConfig, "user");
        mail.Password = GetString(mailConfig, "password") ?? "";
        mail.From = GetString(mailConfig, "from");
        mail.PickupDirectory = GetString(mailConfig, "pickupDirectory");
        mail.EnableSsl = true;
        mail.Port = 587;
        object number;
        if (mailConfig.TryGetValue("port", out number) && number is int)
        {
            mail.Port = (int)number;
        }
        object flag;
        if (mailConfig.TryGetValue("enableSsl", out flag) && flag is bool)
        {
            mail.EnableSsl = (bool)flag;
        }
        if (string.IsNullOrWhiteSpace(mail.From))
        {
            throw new InvalidOperationException("mail.from is missing in App_Data/run-balkan.config.json.");
        }
        if (string.IsNullOrEmpty(mail.PickupDirectory) && (string.IsNullOrWhiteSpace(mail.Host) || string.IsNullOrEmpty(mail.Password)))
        {
            throw new InvalidOperationException("mail.host and mail.password are required in App_Data/run-balkan.config.json when mail.pickupDirectory is empty.");
        }
        settings.Mail = mail;
        return settings;
    }

    private static SqlConnection OpenConnection(Settings settings)
    {
        SqlConnection connection = new SqlConnection(settings.ConnectionString);
        try
        {
            connection.Open();
            return connection;
        }
        catch
        {
            connection.Dispose();
            throw;
        }
    }

    private static SqlCommand CreateProcedure(SqlConnection connection, string name)
    {
        SqlCommand command = new SqlCommand(name, connection);
        command.CommandType = CommandType.StoredProcedure;
        return command;
    }

    // ---- tokens ----

    // 32 random bytes as base64url (43 characters).
    private static string NewToken()
    {
        byte[] bytes = new byte[32];
        using (RNGCryptoServiceProvider random = new RNGCryptoServiceProvider())
        {
            random.GetBytes(bytes);
        }
        return Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    private static byte[] HashToken(string token)
    {
        using (SHA256 sha = SHA256.Create())
        {
            return sha.ComputeHash(Encoding.ASCII.GetBytes(token));
        }
    }

    // ---- cookies ----

    // The cookies are set for the registrable host without "www." (Domain=run-balkan.com), so that a sign-in on
    // www.run-balkan.com also holds on run-balkan.com and back. A cookie without Domain is host-only: the first
    // version set them so, and those old cookies are expired here whenever the domain cookies are written.
    private static void SetSessionCookies(HttpContext context, string sessionToken)
    {
        string domain = CookieDomain(context);
        if (domain != null)
        {
            SetCookie(context, SessionCookie, "", 0, true, null);
            SetCookie(context, MarkerCookie, "", 0, false, null);
        }
        SetCookie(context, SessionCookie, sessionToken, CookieMaxAgeSeconds, true, domain);
        SetCookie(context, MarkerCookie, "1", CookieMaxAgeSeconds, false, domain);
    }

    private static void ClearSessionCookies(HttpContext context)
    {
        string domain = CookieDomain(context);
        if (domain != null)
        {
            SetCookie(context, SessionCookie, "", 0, true, domain);
            SetCookie(context, MarkerCookie, "", 0, false, domain);
        }
        SetCookie(context, SessionCookie, "", 0, true, null);
        SetCookie(context, MarkerCookie, "", 0, false, null);
    }

    // The request host without a leading "www.", or null for localhost, an IP address or a single-label host
    // (a host-only cookie then).
    private static string CookieDomain(HttpContext context)
    {
        string host = (context.Request.Url.Host ?? "").Trim().TrimEnd('.').ToLowerInvariant();
        IPAddress ignored;
        if (host.IndexOf('.') < 0 || IPAddress.TryParse(host, out ignored) || host.StartsWith("["))
        {
            return null;
        }
        if (host.StartsWith("www.") && host.IndexOf('.', 4) > 0)
        {
            host = host.Substring(4);
        }
        return host;
    }

    private static void SetCookie(HttpContext context, string name, string value, int maxAgeSeconds, bool httpOnly,
        string domain)
    {
        string text = name + "=" + value + "; Max-Age=" + maxAgeSeconds.ToString(CultureInfo.InvariantCulture)
            + (domain != null ? "; Domain=" + domain : "")
            + "; Path=/" + (httpOnly ? "; HttpOnly" : "") + "; SameSite=Lax";
        if (context.Request.IsSecureConnection)
        {
            text += "; Secure";
        }
        context.Response.AppendHeader("Set-Cookie", text);
    }

    private static Dictionary<string, string> ParseCookies(string header)
    {
        Dictionary<string, string> cookies = new Dictionary<string, string>();
        if (string.IsNullOrEmpty(header))
        {
            return cookies;
        }
        foreach (string part in header.Split(';'))
        {
            int eq = part.IndexOf('=');
            if (eq < 0)
            {
                continue;
            }
            string name = part.Substring(0, eq).Trim();
            if (!cookies.ContainsKey(name))
            {
                cookies[name] = part.Substring(eq + 1).Trim();
            }
        }
        return cookies;
    }

    // ---- request helpers ----

    private static bool IsMailAddress(string email)
    {
        try
        {
            return new MailAddress(email).Address == email;
        }
        catch (FormatException)
        {
            return false;
        }
    }

    // Only a path of this site: it starts with one "/" and no control characters (browsers drop tabs and line
    // breaks from a URL, so "/<tab>/host" would become "//host").
    private static bool IsLocalPath(string value)
    {
        if (string.IsNullOrEmpty(value) || value.Length > MaxReturnToLength || value[0] != '/')
        {
            return false;
        }
        if (value.Length > 1 && (value[1] == '/' || value[1] == '\\'))
        {
            return false;
        }
        foreach (char c in value)
        {
            if (c < ' ' || c == (char)127)
            {
                return false;
            }
        }
        return true;
    }

    private static string GetString(Dictionary<string, object> body, string key)
    {
        object value;
        return body.TryGetValue(key, out value) ? value as string : null;
    }

    private static string CutOrNull(string value, int maxLength)
    {
        if (string.IsNullOrEmpty(value))
        {
            return null;
        }
        return value.Length <= maxLength ? value : value.Substring(0, maxLength);
    }

    private static byte[] ReadBody(Stream input)
    {
        byte[] buffer = new byte[1024];
        using (MemoryStream result = new MemoryStream())
        {
            int read;
            while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
            {
                if (result.Length + read > MaxBodyBytes)
                {
                    return null;
                }
                result.Write(buffer, 0, read);
            }
            return result.ToArray();
        }
    }

    private static bool IsSameSite(HttpRequest request)
    {
        string fetchSite = request.Headers["Sec-Fetch-Site"];
        if (fetchSite != null)
        {
            return fetchSite == "same-origin";
        }
        string origin = request.Headers["Origin"];
        if (origin == null)
        {
            return true;
        }
        Uri uri;
        return Uri.TryCreate(origin, UriKind.Absolute, out uri)
            && string.Equals(uri.Host, request.Url.Host, StringComparison.OrdinalIgnoreCase);
    }

    // ---- response ----

    private static void WriteJson(HttpContext context, int status, object value)
    {
        HttpResponse response = context.Response;
        response.StatusCode = status;
        response.ContentType = "application/json";
        response.ContentEncoding = Encoding.UTF8;
        response.Write(new JavaScriptSerializer().Serialize(value));
    }

    private static void WriteError(HttpContext context, int status, string message)
    {
        Dictionary<string, object> body = new Dictionary<string, object>();
        body["error"] = message;
        WriteJson(context, status, body);
    }

    // Shared hosting gives no access to server logs, so errors go to a capped file next to the settings file.
    private static void LogError(HttpContext context, string endpoint, Exception ex)
    {
        try
        {
            string path = context.Server.MapPath(ErrorLogFile);
            FileInfo info = new FileInfo(path);
            if (info.Exists && info.Length > MaxErrorLogBytes)
            {
                info.Delete();
            }
            File.AppendAllText(path, DateTime.UtcNow.ToString("o") + " " + context.Request.HttpMethod + " " + endpoint
                + Environment.NewLine + ex + Environment.NewLine + Environment.NewLine);
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
    }
}
