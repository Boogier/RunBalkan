<%@ WebHandler Language="C#" Class="ChoirApi" %>

using System;
using System.Collections.Generic;
using System.Data;
using System.Data.SqlClient;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Web;
using System.Web.Script.Serialization;

// API of the choir pages on their own origin, so the HttpOnly identity cookies are first-party. /choir-api.ashx/<endpoint>:
// the host has no URL Rewrite; data in schema choir (sql/init.sql).
public class ChoirApi : IHttpHandler
{
    // Plain-text connection string kept only on the host; IIS blocks .config by extension and App_Data as a hidden segment.
    private const string ConnectionFile = "~/App_Data/choir-db.config";
    private const string ErrorLogFile = "~/App_Data/choir-errors.log";
    private const int MaxErrorLogBytes = 1048576;
    private const int MaxBodyBytes = 16384;
    private const string MemberCookie = "choirMember";
    private const string DeviceCookie = "choirDevice";
    // 400 days, the longest lifetime browsers keep.
    private const int CookieMaxAgeSeconds = 34560000;
    private const int MaxNameLength = 50;
    private const string NameRuleMessage = "Names may contain only Latin letters, spaces, hyphens and apostrophes.";
    private const string LatinLetter = @"A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F";
    private const int MaxEmailLength = 254;
    private const int MaxPhoneLength = 32;
    private const string MemberNotFound = "Member not found.";

    // Belgrade time, the same zone the pages use.
    private static readonly TimeZoneInfo ChoirTimeZone = TimeZoneInfo.FindSystemTimeZoneById("Central Europe Standard Time");
    private static readonly Regex NamePattern = new Regex("^[" + LatinLetter + "]+(?:[ '-][" + LatinLetter + "]+)*$", RegexOptions.CultureInvariant);
    private static readonly Regex SearchPattern = new Regex("^[" + LatinLetter + " '-]*$", RegexOptions.CultureInvariant);
    private static readonly Regex EmailPattern = new Regex(@"^[^@\s]+@[^@\s]+\.[^@\s]+$", RegexOptions.CultureInvariant);
    private static readonly Regex PhonePattern = new Regex(@"^\+?[0-9 ()./-]+$", RegexOptions.CultureInvariant);

    public bool IsReusable { get { return true; } }

    private class Day
    {
        public DateTime Date;
        public DateTime RehearsalDate;
        public bool RehearsalCancelled;
        public string RehearsalPlace;
        public string RehearsalComment;
        public bool HasRehearsal;
        public Dictionary<string, object> Member;
        public bool Attended;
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
            if (request.HttpMethod == "GET")
            {
                HandleGet(context, endpoint);
            }
            else if (request.HttpMethod == "POST")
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

    private void HandleGet(HttpContext context, string endpoint)
    {
        switch (endpoint)
        {
            case "today":
                GetToday(context);
                break;
            case "members":
                FindMembers(context);
                break;
            case "rehearsals":
                GetRehearsals(context);
                break;
            case "summary":
                GetSummary(context);
                break;
            default:
                WriteError(context, 404, "Not found.");
                break;
        }
    }

    private void HandlePost(HttpContext context, string endpoint)
    {
        if (Array.IndexOf(new string[] { "members", "member", "attendance", "forget" }, endpoint) < 0)
        {
            WriteError(context, 404, "Not found.");
            return;
        }

        // SameSite=Lax keeps the cookies off a cross-site POST, but the browser still applies the Set-Cookie
        // of its answer, so a foreign form could switch the member.
        if (!IsSameSite(context.Request))
        {
            WriteError(context, 403, "Cross-site request.");
            return;
        }
        if (context.Request.ContentLength > MaxBodyBytes)
        {
            WriteError(context, 413, "Request body is too large.");
            return;
        }
        byte[] body = ReadBody(context.Request.InputStream);
        if (body == null)
        {
            WriteError(context, 413, "Request body is too large.");
            return;
        }
        System.Collections.Specialized.NameValueCollection form =
            HttpUtility.ParseQueryString(Encoding.UTF8.GetString(body));

        switch (endpoint)
        {
            case "members":
                AddMember(context, form);
                break;
            case "member":
                SelectMember(context, form);
                break;
            case "attendance":
                MarkAttendance(context, form);
                break;
            default:
                Forget(context);
                break;
        }
    }

    private void GetToday(HttpContext context)
    {
        Dictionary<string, string> cookies = ParseCookies(context.Request.Headers["Cookie"]);
        int? memberId = CookieMemberId(cookies);
        Day day = ReadDay(context, Today(), memberId);

        Guid? device = CookieDeviceKey(cookies);
        Guid deviceKey = device.HasValue ? device.Value : Guid.NewGuid();
        SetCookie(context, DeviceCookie, deviceKey.ToString("D"), CookieMaxAgeSeconds);
        if (day.Member != null)
        {
            SetCookie(context, MemberCookie, ((int)day.Member["id"]).ToString(CultureInfo.InvariantCulture), CookieMaxAgeSeconds);
        }
        else if (cookies.ContainsKey(MemberCookie))
        {
            SetCookie(context, MemberCookie, "", 0);
        }
        WriteJson(context, 200, DayToJson(day));
    }

    private void FindMembers(HttpContext context)
    {
        System.Collections.Specialized.NameValueCollection query = HttpUtility.ParseQueryString(context.Request.Url.Query);
        string first = NormalizeName(query["firstName"]);
        string last = NormalizeName(query["lastName"]);
        if (!IsValidSearch(first) || !IsValidSearch(last))
        {
            WriteError(context, 400, NameRuleMessage);
            return;
        }

        List<object> members = new List<object>();
        if (first.Length > 0 || last.Length > 0)
        {
            using (SqlConnection connection = OpenConnection(context))
            using (SqlCommand command = CreateProcedure(connection, "choir.sp_FindMembers"))
            {
                command.Parameters.Add("@FirstName", SqlDbType.NVarChar, MaxNameLength).Value = first;
                command.Parameters.Add("@LastName", SqlDbType.NVarChar, MaxNameLength).Value = last;
                using (SqlDataReader reader = command.ExecuteReader())
                {
                    while (reader.Read())
                    {
                        members.Add(ReadMember(reader, "Id"));
                    }
                }
            }
        }
        WriteJson(context, 200, members);
    }

    private void AddMember(HttpContext context, System.Collections.Specialized.NameValueCollection form)
    {
        string first = NormalizeName(form["firstName"]);
        string last = NormalizeName(form["lastName"]);
        if (!IsValidName(first) || !IsValidName(last))
        {
            WriteError(context, 400, NameRuleMessage + " Each name is 1 to 50 characters.");
            return;
        }
        int voice = ParseInt(form["voice"]);
        if (voice < 1 || voice > 4)
        {
            WriteError(context, 400, "Voice must be 1 (soprano), 2 (alto), 3 (tenor) or 4 (bass).");
            return;
        }
        // E-mail and phone are optional: a missing or empty value is stored as NULL.
        string email = NormalizeName(form["email"]);
        if (email.Length > 0 && !IsValidEmail(email))
        {
            WriteError(context, 400, "E-mail is not valid.");
            return;
        }
        string phone = NormalizeName(form["phone"]);
        if (phone.Length > 0 && !IsValidPhone(phone))
        {
            WriteError(context, 400, "Phone must have 6 to 15 digits and may also contain +, spaces, brackets, dots, slashes and hyphens.");
            return;
        }

        Dictionary<string, object> member = null;
        using (SqlConnection connection = OpenConnection(context))
        using (SqlCommand command = CreateProcedure(connection, "choir.sp_AddMember"))
        {
            command.Parameters.Add("@FirstName", SqlDbType.NVarChar, MaxNameLength).Value = first;
            command.Parameters.Add("@LastName", SqlDbType.NVarChar, MaxNameLength).Value = last;
            command.Parameters.Add("@Voice", SqlDbType.TinyInt).Value = (byte)voice;
            command.Parameters.Add("@Email", SqlDbType.NVarChar, MaxEmailLength).Value = email.Length > 0 ? (object)email : DBNull.Value;
            command.Parameters.Add("@Phone", SqlDbType.NVarChar, MaxPhoneLength).Value = phone.Length > 0 ? (object)phone : DBNull.Value;
            using (SqlDataReader reader = command.ExecuteReader())
            {
                if (reader.Read())
                {
                    member = ReadMember(reader, "Id");
                }
            }
        }
        if (member == null)
        {
            throw new InvalidOperationException("choir.sp_AddMember returned no row.");
        }
        RememberMember(context, (int)member["id"]);
        WriteJson(context, 200, member);
    }

    private void SelectMember(HttpContext context, System.Collections.Specialized.NameValueCollection form)
    {
        int memberId = ParseInt(form["memberId"]);
        if (memberId <= 0)
        {
            WriteError(context, 400, "Parameter 'memberId' must be a positive number.");
            return;
        }

        // sp_GetDay also returns the member row, so no new procedure is needed.
        Dictionary<string, object> member = ReadDay(context, Today(), memberId).Member;
        if (member == null)
        {
            WriteError(context, 404, MemberNotFound);
            return;
        }
        RememberMember(context, memberId);
        WriteJson(context, 200, member);
    }

    private void Forget(HttpContext context)
    {
        SetCookie(context, MemberCookie, "", 0);
        WriteJson(context, 200, new Dictionary<string, object>());
    }

    private void MarkAttendance(HttpContext context, System.Collections.Specialized.NameValueCollection form)
    {
        Dictionary<string, string> cookies = ParseCookies(context.Request.Headers["Cookie"]);
        int? memberId = CookieMemberId(cookies);
        if (!memberId.HasValue)
        {
            SetCookie(context, MemberCookie, "", 0);
            WriteError(context, 404, MemberNotFound);
            return;
        }

        // Another tab may have switched the member after this page was drawn; the page reloads on 409.
        if (ParseInt(form["memberId"]) != memberId.Value)
        {
            WriteError(context, 409, "The member on the page is not the member of this browser.");
            return;
        }

        Guid? device = CookieDeviceKey(cookies);
        Guid deviceKey = device.HasValue ? device.Value : Guid.NewGuid();
        string userAgent = CutOrNull(context.Request.UserAgent, 512);
        string ipAddress = CutOrNull(context.Request.UserHostAddress, 45);

        int result;
        using (SqlConnection connection = OpenConnection(context))
        using (SqlCommand command = CreateProcedure(connection, "choir.sp_MarkAttendance"))
        {
            command.Parameters.Add("@Date", SqlDbType.Date).Value = Today();
            command.Parameters.Add("@MemberId", SqlDbType.Int).Value = memberId.Value;
            command.Parameters.Add("@DeviceKey", SqlDbType.UniqueIdentifier).Value = deviceKey;
            command.Parameters.Add("@UserAgent", SqlDbType.NVarChar, 512).Value = (object)userAgent ?? DBNull.Value;
            command.Parameters.Add("@IpAddress", SqlDbType.VarChar, 45).Value = (object)ipAddress ?? DBNull.Value;
            result = (int)command.ExecuteScalar();
        }

        switch (result)
        {
            case 0:
                WriteError(context, 409, "There is no rehearsal today.");
                break;
            case 4:
                WriteError(context, 409, "The rehearsal today is cancelled.");
                break;
            case 1:
            case 2:
                RememberMember(context, memberId.Value);
                SetCookie(context, DeviceCookie, deviceKey.ToString("D"), CookieMaxAgeSeconds);
                Dictionary<string, object> marked = new Dictionary<string, object>();
                marked["status"] = result == 1 ? "marked" : "alreadyMarked";
                WriteJson(context, 200, marked);
                break;
            case 3:
                SetCookie(context, MemberCookie, "", 0);
                WriteError(context, 404, MemberNotFound);
                break;
            default:
                throw new InvalidOperationException("choir.sp_MarkAttendance returned an unexpected result " + result + ".");
        }
    }

    private void GetRehearsals(HttpContext context)
    {
        DateTime today = Today();
        List<object> rehearsals = new List<object>();
        using (SqlConnection connection = OpenConnection(context))
        using (SqlCommand command = CreateProcedure(connection, "choir.sp_GetRehearsals"))
        {
            command.Parameters.Add("@From", SqlDbType.Date).Value = today;
            using (SqlDataReader reader = command.ExecuteReader())
            {
                while (reader.Read())
                {
                    rehearsals.Add(RehearsalJson((DateTime)reader["Date"], (bool)reader["Cancelled"], reader["Place"] as string, reader["Comment"] as string));
                }
            }
        }
        Dictionary<string, object> body = new Dictionary<string, object>();
        body["today"] = FormatDate(today);
        body["rehearsals"] = rehearsals;
        WriteJson(context, 200, body);
    }

    private void GetSummary(HttpContext context)
    {
        DateTime today = Today();
        List<object> rehearsals = new List<object>();
        List<object> members = new List<object>();
        List<object> attendance = new List<object>();
        using (SqlConnection connection = OpenConnection(context))
        using (SqlCommand command = CreateProcedure(connection, "choir.sp_GetSummary"))
        {
            command.Parameters.Add("@To", SqlDbType.Date).Value = today;
            using (SqlDataReader reader = command.ExecuteReader())
            {
                while (reader.Read())
                {
                    Dictionary<string, object> row = new Dictionary<string, object>();
                    row["id"] = (int)reader["Id"];
                    row["date"] = FormatDate((DateTime)reader["Date"]);
                    rehearsals.Add(row);
                }
                if (reader.NextResult())
                {
                    while (reader.Read())
                    {
                        members.Add(ReadMember(reader, "Id"));
                    }
                }
                if (reader.NextResult())
                {
                    while (reader.Read())
                    {
                        Dictionary<string, object> pair = new Dictionary<string, object>();
                        pair["rehearsalId"] = (int)reader["RehearsalId"];
                        pair["memberId"] = (int)reader["MemberId"];
                        attendance.Add(pair);
                    }
                }
            }
        }
        Dictionary<string, object> body = new Dictionary<string, object>();
        body["today"] = FormatDate(today);
        body["rehearsals"] = rehearsals;
        body["members"] = members;
        body["attendance"] = attendance;
        WriteJson(context, 200, body);
    }

    private static Day ReadDay(HttpContext context, DateTime today, int? memberId)
    {
        Day day = new Day();
        day.Date = today;
        using (SqlConnection connection = OpenConnection(context))
        using (SqlCommand command = CreateProcedure(connection, "choir.sp_GetDay"))
        {
            command.Parameters.Add("@Date", SqlDbType.Date).Value = today;
            command.Parameters.Add("@MemberId", SqlDbType.Int).Value = memberId.HasValue ? (object)memberId.Value : DBNull.Value;
            using (SqlDataReader reader = command.ExecuteReader())
            {
                if (reader.Read())
                {
                    if (reader["RehearsalId"] != DBNull.Value)
                    {
                        day.HasRehearsal = true;
                        day.RehearsalDate = (DateTime)reader["RehearsalDate"];
                        day.RehearsalCancelled = (bool)reader["RehearsalCancelled"];
                        day.RehearsalPlace = reader["RehearsalPlace"] as string;
                        day.RehearsalComment = reader["RehearsalComment"] as string;
                    }
                    if (reader["MemberId"] != DBNull.Value)
                    {
                        day.Member = ReadMember(reader, "MemberId");
                    }
                    day.Attended = (bool)reader["Attended"];
                }
            }
        }
        return day;
    }

    private static Dictionary<string, object> DayToJson(Day day)
    {
        Dictionary<string, object> body = new Dictionary<string, object>();
        body["date"] = FormatDate(day.Date);
        body["rehearsal"] = day.HasRehearsal ? RehearsalJson(day.RehearsalDate, day.RehearsalCancelled, day.RehearsalPlace, day.RehearsalComment) : null;
        body["member"] = day.Member;
        body["attended"] = day.Attended;
        return body;
    }

    // "date" is the day, "time" is Belgrade time to the minute (null while the rehearsal has no time set: 00:00).
    private static Dictionary<string, object> RehearsalJson(DateTime value, bool cancelled, string place, string comment)
    {
        Dictionary<string, object> row = new Dictionary<string, object>();
        row["date"] = FormatDate(value);
        row["time"] = value.TimeOfDay == TimeSpan.Zero ? null : value.ToString("HH:mm", CultureInfo.InvariantCulture);
        row["cancelled"] = cancelled;
        row["place"] = place;
        row["comment"] = comment;
        return row;
    }

    private static Dictionary<string, object> ReadMember(IDataRecord record, string idColumn)
    {
        Dictionary<string, object> member = new Dictionary<string, object>();
        member["id"] = (int)record[idColumn];
        member["firstName"] = (string)record["FirstName"];
        member["lastName"] = (string)record["LastName"];
        member["voice"] = (int)(byte)record["Voice"];
        return member;
    }

    private static DateTime Today()
    {
        return TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, ChoirTimeZone).Date;
    }

    private static string FormatDate(DateTime value)
    {
        return value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    }

    private static SqlConnection OpenConnection(HttpContext context)
    {
        string text = "";
        string path = context.Server.MapPath(ConnectionFile);
        if (File.Exists(path))
        {
            text = File.ReadAllText(path).Trim();
        }
        if (text.Length == 0)
        {
            throw new InvalidOperationException("App_Data/choir-db.config is missing or empty.");
        }

        SqlConnection connection = new SqlConnection(text);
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

    private static string NormalizeName(string value)
    {
        string text = (value ?? "").Trim();
        try
        {
            // A lone surrogate (form text %uD800) cannot be normalized; the name rules then reject it with 400.
            text = text.Normalize(NormalizationForm.FormC);
        }
        catch (ArgumentException)
        {
        }
        text = text.Replace('\u2019', '\'');
        return Regex.Replace(text, @"\s+", " ");
    }

    private static bool IsValidName(string name)
    {
        return name.Length >= 1 && name.Length <= MaxNameLength && NamePattern.IsMatch(name);
    }

    private static bool IsValidSearch(string text)
    {
        return text.Length <= MaxNameLength && SearchPattern.IsMatch(text);
    }

    // Both expect a normalized, non-empty value.
    private static bool IsValidEmail(string text)
    {
        return text.Length <= MaxEmailLength && EmailPattern.IsMatch(text);
    }

    private static bool IsValidPhone(string text)
    {
        if (text.Length > MaxPhoneLength || !PhonePattern.IsMatch(text))
        {
            return false;
        }
        int digits = Regex.Replace(text, "[^0-9]", "").Length;
        return digits >= 6 && digits <= 15;
    }

    private static string CutOrNull(string value, int maxLength)
    {
        if (string.IsNullOrEmpty(value))
        {
            return null;
        }
        return value.Length <= maxLength ? value : value.Substring(0, maxLength);
    }

    private static int ParseInt(string value)
    {
        int parsed;
        return int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out parsed) ? parsed : 0;
    }

    // Raw header parsing: Request.Cookies would run ASP.NET request validation over every cookie of the site.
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

    private static int? CookieMemberId(Dictionary<string, string> cookies)
    {
        string value;
        if (!cookies.TryGetValue(MemberCookie, out value) || value.Length < 1 || value.Length > 9)
        {
            return null;
        }
        foreach (char c in value)
        {
            if (c < '0' || c > '9')
            {
                return null;
            }
        }
        int id = ParseInt(value);
        return id > 0 ? (int?)id : null;
    }

    private static Guid? CookieDeviceKey(Dictionary<string, string> cookies)
    {
        string value;
        Guid key;
        if (cookies.TryGetValue(DeviceCookie, out value) && Guid.TryParse(value, out key))
        {
            return key;
        }
        return null;
    }

    // The cookies are set for the request host without "www." (Domain=run-balkan.com), so that they hold on both
    // www.run-balkan.com and run-balkan.com. A cookie without Domain is host-only: the first version set them so,
    // and the old cookie of the same name is expired with every write, so that the browser does not send both.
    private static void SetCookie(HttpContext context, string name, string value, int maxAgeSeconds)
    {
        string domain = CookieDomain(context);
        if (domain != null)
        {
            AppendCookie(context, name, "", 0, null);
        }
        AppendCookie(context, name, value, maxAgeSeconds, domain);
    }

    private static void AppendCookie(HttpContext context, string name, string value, int maxAgeSeconds, string domain)
    {
        string text = name + "=" + value + "; Max-Age=" + maxAgeSeconds.ToString(CultureInfo.InvariantCulture)
            + (domain != null ? "; Domain=" + domain : "")
            + "; Path=/; HttpOnly; SameSite=Lax";
        if (context.Request.IsSecureConnection)
        {
            text += "; Secure";
        }
        context.Response.AppendHeader("Set-Cookie", text);
    }

    // The request host without a leading "www.", or null for localhost, an IP address or a single-label host
    // (a host-only cookie then, as on the dev server).
    private static string CookieDomain(HttpContext context)
    {
        string host = (context.Request.Url.Host ?? "").Trim().TrimEnd('.').ToLowerInvariant();
        System.Net.IPAddress ignored;
        if (host.IndexOf('.') < 0 || System.Net.IPAddress.TryParse(host, out ignored) || host.StartsWith("["))
        {
            return null;
        }
        if (host.StartsWith("www.") && host.IndexOf('.', 4) > 0)
        {
            host = host.Substring(4);
        }
        return host;
    }

    private static void RememberMember(HttpContext context, int memberId)
    {
        SetCookie(context, MemberCookie, memberId.ToString(CultureInfo.InvariantCulture), CookieMaxAgeSeconds);
    }

    // Returns null as soon as more than MaxBodyBytes have arrived (a chunked body has no Content-Length).
    private static byte[] ReadBody(Stream input)
    {
        byte[] buffer = new byte[4096];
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

    // Shared hosting gives no access to server logs, so errors go to a capped file next to the connection string.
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
