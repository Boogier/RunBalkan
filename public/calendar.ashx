<%@ WebHandler Language="C#" Class="CalendarFeed" %>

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

// ICS feed of the favorites of a visitor of run-balkan.com on its own origin: /calendar.ashx/<token>.ics
// Calendar apps (Google, Apple, Outlook) fetch it without cookies, so the secret token in the address is the only
// access; it lets one read the favorites of one user (no e-mail is in the feed). GET/HEAD only. The token is never
// written to the error log. Data: dbo.sp_GetCalendarFeed (Trcara/db/008_CalendarFeed.sql); the feed is created and
// turned off through auth-api.ashx. The host has no URL Rewrite, hence PathInfo.
// The source is ASCII-only (Cyrillic as \uXXXX), like the other handlers: the host compiles .ashx with the ANSI code page.
// Format: RFC 5545 (CRLF, lines folded at 75 octets without cutting a UTF-8 character, TEXT escaped).
// Only the settings reader is repeated from the other handlers on purpose: a compile error must not take down
// every handler.
public class CalendarFeed : IHttpHandler
{
    private const string ConfigFile = "~/App_Data/run-balkan.config.json";
    private const string ErrorLogFile = "~/App_Data/calendar-errors.log";
    private const int MaxErrorLogBytes = 1048576;
    private const int CacheSeconds = 3600;
    private const int MaxFoldOctets = 75;
    private const string UidDomain = "run-balkan.com";
    // The registration deadline is a date; its reminder is a moment (no duration) at this Belgrade hour.
    private const int ReminderHour = 12;

    private static readonly Regex PathPattern = new Regex(@"^/([A-Za-z0-9_-]{43})\.ics$", RegexOptions.CultureInvariant);
    // Belgrade time, the same zone the pages use.
    private static readonly TimeZoneInfo PageTimeZone = TimeZoneInfo.FindSystemTimeZoneById("Central Europe Standard Time");
    // SEQUENCE of an event is the number of minutes between this date and the last update of the competition,
    // so that a calendar app sees a newer version whenever the data changes.
    private static readonly DateTime SequenceEpoch = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc);

    public bool IsReusable { get { return true; } }

    private class Distance
    {
        public decimal? Km;
        public int? ElevationGainM;
        public DateTime? StartDate;
        public string Description;
    }

    private class Link
    {
        public string Type; // website, facebook, instagram, email
        public string Url;
    }

    private class Competition
    {
        public int Id;
        public string Name;
        public string Type;
        public DateTime StartDate;
        public DateTime? RegistrationDeadline;
        public string CountryName;
        public string City;
        public DateTime UpdatedAt;
        public bool Cancelled;
        public List<Distance> Distances = new List<Distance>();
        public List<Link> Links = new List<Link>();
    }

    public void ProcessRequest(HttpContext context)
    {
        HttpRequest request = context.Request;

        // Otherwise IIS replaces our 4xx/5xx answers with its own error page.
        context.Response.TrySkipIisCustomErrors = true;

        try
        {
            if (request.HttpMethod != "GET" && request.HttpMethod != "HEAD")
            {
                WriteNotFound(context);
                return;
            }
            Match match = PathPattern.Match(request.PathInfo ?? "");
            if (!match.Success)
            {
                WriteNotFound(context);
                return;
            }
            GetFeed(context, match.Groups[1].Value);
        }
        catch (Exception ex)
        {
            // Not even the endpoint is logged: its path is the token.
            LogError(context, ex);
            context.Response.ClearContent();
            context.Response.Cache.SetNoStore();
            context.Response.StatusCode = 500;
            context.Response.ContentType = "text/plain";
            context.Response.Write("Server error.");
        }
    }

    private void GetFeed(HttpContext context, string token)
    {
        List<Competition> competitions = new List<Competition>();
        Dictionary<int, Competition> byId = new Dictionary<int, Competition>();
        bool found;
        string lang;
        string siteUrl;

        string connectionString = LoadSettings(context, out siteUrl);
        using (SqlConnection connection = new SqlConnection(connectionString))
        {
            connection.Open();
            using (SqlCommand command = new SqlCommand("dbo.sp_GetCalendarFeed", connection))
            {
                command.CommandType = CommandType.StoredProcedure;
                command.Parameters.Add("@Token", SqlDbType.VarChar, 43).Value = token;
                SqlParameter foundParameter = command.Parameters.Add("@Found", SqlDbType.Bit);
                foundParameter.Direction = ParameterDirection.Output;
                SqlParameter langParameter = command.Parameters.Add("@Lang", SqlDbType.VarChar, 2);
                langParameter.Direction = ParameterDirection.Output;

                using (SqlDataReader reader = command.ExecuteReader())
                {
                    while (reader.Read())
                    {
                        Competition competition = new Competition();
                        competition.Id = (int)reader["Id"];
                        competition.Name = (string)reader["Name"];
                        competition.Type = (string)reader["TypeName"];
                        competition.StartDate = (DateTime)reader["StartDate"];
                        competition.RegistrationDeadline = reader["RegistrationDeadline"] == DBNull.Value
                            ? (DateTime?)null : (DateTime)reader["RegistrationDeadline"];
                        competition.CountryName = reader["CountryName"] as string;
                        competition.City = reader["City"] as string;
                        competition.UpdatedAt = (DateTime)reader["UpdatedAt"];
                        competition.Cancelled = (bool)reader["Cancelled"];
                        competitions.Add(competition);
                        byId[competition.Id] = competition;
                    }

                    if (reader.NextResult())
                    {
                        while (reader.Read())
                        {
                            Competition owner;
                            if (byId.TryGetValue((int)reader["CompetitionId"], out owner))
                            {
                                Distance distance = new Distance();
                                distance.Km = reader["DistanceKm"] == DBNull.Value ? (decimal?)null : (decimal)reader["DistanceKm"];
                                distance.ElevationGainM = reader["ElevationGainM"] == DBNull.Value ? (int?)null : (int)reader["ElevationGainM"];
                                distance.StartDate = reader["StartDate"] == DBNull.Value ? (DateTime?)null : (DateTime)reader["StartDate"];
                                distance.Description = reader["Description"] as string;
                                owner.Distances.Add(distance);
                            }
                        }
                    }

                    if (reader.NextResult())
                    {
                        while (reader.Read())
                        {
                            Link link = MapLink((int)reader["ContactTypeId"], (string)reader["Value"]);
                            Competition owner;
                            if (link != null && byId.TryGetValue((int)reader["CompetitionId"], out owner))
                            {
                                owner.Links.Add(link);
                            }
                        }
                    }
                }

                // Output parameters are filled only after the reader is closed.
                found = foundParameter.Value != DBNull.Value && (bool)foundParameter.Value;
                lang = langParameter.Value as string;
            }
        }

        if (!found)
        {
            WriteNotFound(context);
            return;
        }
        if (lang != "sr" && lang != "ru")
        {
            lang = "en";
        }
        if (string.IsNullOrEmpty(siteUrl))
        {
            siteUrl = context.Request.Url.GetLeftPart(UriPartial.Authority);
        }

        DateTime todayLocal = TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, PageTimeZone).Date;
        byte[] body = new UTF8Encoding(false).GetBytes(BuildCalendar(competitions, lang, siteUrl.TrimEnd('/'), todayLocal));

        HttpResponse response = context.Response;
        response.StatusCode = 200;
        response.ContentType = "text/calendar";
        response.Charset = "utf-8";
        // The feed is personal: no shared caches. A calendar app refreshes it every few hours anyway.
        response.Cache.SetCacheability(HttpCacheability.Private);
        response.Cache.SetMaxAge(TimeSpan.FromSeconds(CacheSeconds));
        response.AppendHeader("X-Robots-Tag", "noindex");
        response.AppendHeader("Content-Disposition", "inline; filename=\"run-balkan-favorites.ics\"");
        response.OutputStream.Write(body, 0, body.Length);
    }

    // ---- iCalendar ----

    private static string BuildCalendar(List<Competition> competitions, string lang, string siteUrl, DateTime todayLocal)
    {
        StringBuilder sb = new StringBuilder();
        AppendLine(sb, "BEGIN:VCALENDAR");
        AppendLine(sb, "VERSION:2.0");
        AppendLine(sb, "PRODID:-//Run-Balkan//Favorites//" + lang.ToUpperInvariant());
        AppendLine(sb, "CALSCALE:GREGORIAN");
        AppendLine(sb, "METHOD:PUBLISH");
        AppendLine(sb, "X-WR-CALNAME:" + Escape(Text(lang, "calendarName")));
        AppendLine(sb, "REFRESH-INTERVAL;VALUE=DURATION:PT6H");
        AppendLine(sb, "X-PUBLISHED-TTL:PT6H");

        foreach (Competition competition in competitions)
        {
            AppendCompetitionEvent(sb, competition, lang, siteUrl);
            if (competition.RegistrationDeadline.HasValue && !competition.Cancelled
                && competition.RegistrationDeadline.Value.Date >= todayLocal)
            {
                AppendDeadlineEvent(sb, competition, lang, siteUrl);
            }
        }

        AppendLine(sb, "END:VCALENDAR");
        return sb.ToString();
    }

    private static void AppendCompetitionEvent(StringBuilder sb, Competition c, string lang, string siteUrl)
    {
        DateTime end = c.StartDate.Date;
        foreach (Distance distance in c.Distances)
        {
            if (distance.StartDate.HasValue && distance.StartDate.Value.Date > end)
            {
                end = distance.StartDate.Value.Date;
            }
        }

        string title = c.Cancelled ? "[" + Text(lang, "cancelled") + "] " + c.Name : c.Name;
        string firstWebsite = FirstWebsite(c);

        AppendLine(sb, "BEGIN:VEVENT");
        AppendLine(sb, "UID:competition-" + c.Id.ToString(CultureInfo.InvariantCulture) + "@" + UidDomain);
        AppendStamp(sb, c);
        AppendLine(sb, "DTSTART;VALUE=DATE:" + FormatDate(c.StartDate));
        AppendLine(sb, "DTEND;VALUE=DATE:" + FormatDate(end.AddDays(1)));
        AppendLine(sb, "SUMMARY:" + Escape(title));
        string location = Location(c);
        if (location.Length > 0)
        {
            AppendLine(sb, "LOCATION:" + Escape(location));
        }
        AppendLine(sb, "DESCRIPTION:" + Escape(Describe(c, lang, siteUrl)));
        if (firstWebsite != null)
        {
            AppendLine(sb, "URL:" + firstWebsite);
        }
        AppendLine(sb, "TRANSP:TRANSPARENT");
        if (c.Cancelled)
        {
            AppendLine(sb, "STATUS:CANCELLED");
        }
        AppendLine(sb, "END:VEVENT");
    }

    // A reminder, not an all-day event: the deadline is a date without a time, so it is a timed event of zero duration
    // (no DTEND) at ReminderHour (Belgrade time) on the last day to register, with an alarm at its start. The start is
    // written in UTC, so no VTIMEZONE is needed. The description has the contacts of the competition, to register from the reminder.
    private static void AppendDeadlineEvent(StringBuilder sb, Competition c, string lang, string siteUrl)
    {
        DateTime local = DateTime.SpecifyKind(c.RegistrationDeadline.Value.Date.AddHours(ReminderHour), DateTimeKind.Unspecified);
        DateTime start = TimeZoneInfo.ConvertTimeToUtc(local, PageTimeZone);
        string title = Text(lang, "deadline") + ": " + c.Name;

        List<string> lines = new List<string>();
        lines.Add(Text(lang, "registrationUntil") + ": " + c.RegistrationDeadline.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
        lines.AddRange(ContactLines(c, lang));
        lines.Add("Run-Balkan: " + siteUrl + "/races.html");

        AppendLine(sb, "BEGIN:VEVENT");
        AppendLine(sb, "UID:deadline-" + c.Id.ToString(CultureInfo.InvariantCulture) + "@" + UidDomain);
        AppendStamp(sb, c);
        AppendLine(sb, "DTSTART:" + FormatDateTimeUtc(start));
        AppendLine(sb, "SUMMARY:" + Escape(title));
        AppendLine(sb, "DESCRIPTION:" + Escape(string.Join("\n", lines.ToArray())));
        string website = FirstWebsite(c);
        if (website != null)
        {
            AppendLine(sb, "URL:" + website);
        }
        AppendLine(sb, "TRANSP:TRANSPARENT");
        AppendLine(sb, "BEGIN:VALARM");
        AppendLine(sb, "ACTION:DISPLAY");
        AppendLine(sb, "DESCRIPTION:" + Escape(title));
        AppendLine(sb, "TRIGGER:PT0S");
        AppendLine(sb, "END:VALARM");
        AppendLine(sb, "END:VEVENT");
    }

    private static void AppendStamp(StringBuilder sb, Competition c)
    {
        DateTime updated = DateTime.SpecifyKind(c.UpdatedAt, DateTimeKind.Utc);
        string stamp = updated.ToString("yyyyMMdd'T'HHmmss'Z'", CultureInfo.InvariantCulture);
        AppendLine(sb, "DTSTAMP:" + stamp);
        AppendLine(sb, "LAST-MODIFIED:" + stamp);
        int sequence = (int)Math.Max(0, (updated - SequenceEpoch).TotalMinutes);
        AppendLine(sb, "SEQUENCE:" + sequence.ToString(CultureInfo.InvariantCulture));
    }

    private static string Location(Competition c)
    {
        bool hasCity = !string.IsNullOrWhiteSpace(c.City);
        bool hasCountry = !string.IsNullOrWhiteSpace(c.CountryName);
        if (hasCity && hasCountry)
        {
            return c.City.Trim() + ", " + c.CountryName.Trim();
        }
        return hasCity ? c.City.Trim() : (hasCountry ? c.CountryName.Trim() : "");
    }

    // Plain text with "\n" between the lines; it is escaped once when the property is written.
    private static string Describe(Competition c, string lang, string siteUrl)
    {
        List<string> lines = new List<string>();
        lines.Add(Text(lang, "type") + ": " + TypeName(lang, c.Type));

        List<string> distances = new List<string>();
        foreach (Distance distance in c.Distances)
        {
            string description = (distance.Description ?? "").Trim();
            if (description.Length > 0)
            {
                distances.Add(description);
            }
            else if (distance.Km.HasValue)
            {
                string text = FormatKm(distance.Km.Value) + " " + Text(lang, "km");
                if (distance.ElevationGainM.HasValue)
                {
                    text += " (+" + distance.ElevationGainM.Value.ToString(CultureInfo.InvariantCulture) + " " + Text(lang, "m") + ")";
                }
                distances.Add(text);
            }
        }
        if (distances.Count > 0)
        {
            lines.Add(Text(lang, "distances") + ": " + string.Join(", ", distances.ToArray()));
        }

        if (c.RegistrationDeadline.HasValue)
        {
            lines.Add(Text(lang, "registrationUntil") + ": " + c.RegistrationDeadline.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
        }

        lines.AddRange(ContactLines(c, lang));

        lines.Add("Run-Balkan: " + siteUrl + "/races.html");
        return string.Join("\n", lines.ToArray());
    }

    // "Website: https://...", "Facebook: ...", "Email: ..." for every contact of the competition.
    private static List<string> ContactLines(Competition c, string lang)
    {
        List<string> lines = new List<string>();
        foreach (Link link in c.Links)
        {
            string label = link.Type == "website" ? Text(lang, "website")
                : link.Type == "facebook" ? "Facebook"
                : link.Type == "instagram" ? "Instagram"
                : Text(lang, "email");
            string value = link.Type == "email" && link.Url.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase)
                ? link.Url.Substring(7) : link.Url;
            lines.Add(label + ": " + value);
        }
        return lines;
    }

    private static string FirstWebsite(Competition c)
    {
        foreach (Link link in c.Links)
        {
            if (link.Type == "website")
            {
                return link.Url;
            }
        }
        return null;
    }

    private static string FormatDateTimeUtc(DateTime utc)
    {
        return utc.ToString("yyyyMMdd'T'HHmmss'Z'", CultureInfo.InvariantCulture);
    }

    private static string FormatKm(decimal km)
    {
        return Math.Round(km, 2).ToString("0.##", CultureInfo.InvariantCulture);
    }

    private static string FormatDate(DateTime date)
    {
        return date.ToString("yyyyMMdd", CultureInfo.InvariantCulture);
    }

    // Only http(s) links and e-mail addresses go into the feed (the same rule as in races-api.ashx).
    private static Link MapLink(int contactTypeId, string value)
    {
        string trimmed = value.Trim();
        if (trimmed.Length == 0)
        {
            return null;
        }
        Link link = new Link();
        switch (contactTypeId)
        {
            case 1: link.Type = "website"; break;
            case 2: link.Type = "facebook"; break;
            case 3: link.Type = "instagram"; break;
            case 4:
                link.Type = "email";
                link.Url = trimmed.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase) ? trimmed : "mailto:" + trimmed;
                return link;
            default: return null;
        }
        Uri uri;
        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out uri) || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
        {
            return null;
        }
        link.Url = uri.AbsoluteUri;
        return link;
    }

    // TEXT value of RFC 5545: backslash, semicolon, comma and line breaks are escaped; other control characters dropped.
    private static string Escape(string value)
    {
        if (value == null)
        {
            return "";
        }
        StringBuilder sb = new StringBuilder(value.Length + 8);
        for (int i = 0; i < value.Length; i++)
        {
            char c = value[i];
            if (c == '\r')
            {
                if (i + 1 < value.Length && value[i + 1] == '\n')
                {
                    i++;
                }
                sb.Append("\\n");
            }
            else if (c == '\n')
            {
                sb.Append("\\n");
            }
            else if (c == '\\' || c == ';' || c == ',')
            {
                sb.Append('\\').Append(c);
            }
            else if (c >= ' ' && c != (char)127)
            {
                sb.Append(c);
            }
            else if (c == '\t')
            {
                sb.Append(' ');
            }
        }
        return sb.ToString();
    }

    // A content line, folded at 75 octets: a break never falls inside a UTF-8 character, and a continuation
    // line starts with one space, which counts as an octet of that line.
    private static void AppendLine(StringBuilder sb, string line)
    {
        StringBuilder current = new StringBuilder();
        int octets = 0;
        int i = 0;
        while (i < line.Length)
        {
            int length = (char.IsHighSurrogate(line[i]) && i + 1 < line.Length && char.IsLowSurrogate(line[i + 1])) ? 2 : 1;
            string piece = line.Substring(i, length);
            int size = Encoding.UTF8.GetByteCount(piece);
            if (octets + size > MaxFoldOctets)
            {
                sb.Append(current).Append("\r\n");
                current.Length = 0;
                current.Append(' ');
                octets = 1;
            }
            current.Append(piece);
            octets += size;
            i += length;
        }
        sb.Append(current).Append("\r\n");
    }

    // ---- texts (en/sr/ru, the language of the user) ----

    private static string Text(string lang, string key)
    {
        int index = lang == "sr" ? 1 : (lang == "ru" ? 2 : 0);
        switch (key)
        {
            case "calendarName": return new[] { "Run-Balkan favorites", "Run-Balkan omiljeno", "Run-Balkan: \u0438\u0437\u0431\u0440\u0430\u043D\u043D\u043E\u0435" }[index];
            case "deadline": return new[] { "Registration deadline", "Rok za prijavu", "\u0414\u0435\u0434\u043B\u0430\u0439\u043D \u0440\u0435\u0433\u0438\u0441\u0442\u0440\u0430\u0446\u0438\u0438" }[index];
            case "cancelled": return new[] { "CANCELLED", "OTKAZANO", "\u041E\u0422\u041C\u0415\u041D\u0415\u041D\u041E" }[index];
            case "type": return new[] { "Type", "Tip", "\u0422\u0438\u043F" }[index];
            case "distances": return new[] { "Distances", "Distance", "\u0414\u0438\u0441\u0442\u0430\u043D\u0446\u0438\u0438" }[index];
            case "registrationUntil": return new[] { "Registration until", "Prijave do", "\u0420\u0435\u0433\u0438\u0441\u0442\u0440\u0430\u0446\u0438\u044F \u0434\u043E" }[index];
            case "website": return new[] { "Website", "Sajt", "\u0421\u0430\u0439\u0442" }[index];
            case "email": return new[] { "Email", "Email", "\u041F\u043E\u0447\u0442\u0430" }[index];
            case "km": return new[] { "km", "km", "\u043A\u043C" }[index];
            case "m": return new[] { "m", "m", "\u043C" }[index];
            default: return key;
        }
    }

    private static string TypeName(string lang, string type)
    {
        int index = lang == "sr" ? 1 : (lang == "ru" ? 2 : 0);
        switch (type)
        {
            case "Trail": return new[] { "Trail", "Trail", "\u0422\u0440\u0435\u0439\u043B" }[index];
            case "Asphalt": return new[] { "Asphalt", "Asfalt", "\u0410\u0441\u0444\u0430\u043B\u044C\u0442" }[index];
            case "OCR": return "OCR";
            case "Rogaine": return new[] { "Rogaine", "Rogejning", "\u0420\u043E\u0433\u0435\u0439\u043D" }[index];
            case "Orienteering": return new[] { "Orienteering", "Orijentiring", "\u041E\u0440\u0438\u0435\u043D\u0442\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u0435" }[index];
            case "Other": return new[] { "Other", "Ostalo", "\u0414\u0440\u0443\u0433\u043E\u0435" }[index];
            default: return type;
        }
    }

    // ---- infrastructure ----

    private static void WriteNotFound(HttpContext context)
    {
        context.Response.Cache.SetNoStore();
        context.Response.StatusCode = 404;
        context.Response.ContentType = "text/plain";
        context.Response.Write("Not found.");
    }

    // The connection string and the site address from the JSON settings file on the host (IIS blocks App_Data).
    private static string LoadSettings(HttpContext context, out string siteUrl)
    {
        string path = context.Server.MapPath(ConfigFile);
        if (!File.Exists(path))
        {
            throw new InvalidOperationException("App_Data/run-balkan.config.json is missing.");
        }
        object parsed = new JavaScriptSerializer().DeserializeObject(File.ReadAllText(path, Encoding.UTF8));
        Dictionary<string, object> config = parsed as Dictionary<string, object>;
        object value;
        string connectionString = config != null && config.TryGetValue("connectionString", out value) ? value as string : null;
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException("connectionString is missing or empty in App_Data/run-balkan.config.json.");
        }
        siteUrl = config.TryGetValue("siteUrl", out value) ? value as string : null;
        return connectionString.Trim();
    }

    // Shared hosting gives no access to server logs, so errors go to a capped file next to the settings file.
    private static void LogError(HttpContext context, Exception ex)
    {
        try
        {
            string path = context.Server.MapPath(ErrorLogFile);
            FileInfo info = new FileInfo(path);
            if (info.Exists && info.Length > MaxErrorLogBytes)
            {
                info.Delete();
            }
            File.AppendAllText(path, DateTime.UtcNow.ToString("o") + " " + context.Request.HttpMethod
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
