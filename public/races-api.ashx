<%@ WebHandler Language="C#" Class="RacesApi" %>

using System;
using System.Collections.Generic;
using System.Data;
using System.Data.SqlClient;
using System.Globalization;
using System.IO;
using System.Text;
using System.Web;
using System.Web.Script.Serialization;

// Read-only API of the races page (races.html) on its own origin: /races-api.ashx/competitions[?from=yyyy-MM-dd&to=yyyy-MM-dd].
// The host has no URL Rewrite, hence PathInfo. Data: published competitions of the separate Trcara database
// (dbo.sp_GetPublishedCompetitions, repo Trcara). Same JSON contract as the former wwwOrient GET runbalkan/competitions.
public class RacesApi : IHttpHandler
{
    // Settings (connection string, mail) kept only on the host as JSON; IIS blocks App_Data as a hidden segment.
    // The same small reader is in auth-api.ashx on purpose: a compile error must not take down every handler.
    private const string ConfigFile = "~/App_Data/run-balkan.config.json";
    private const string ErrorLogFile = "~/App_Data/races-errors.log";
    private const int MaxErrorLogBytes = 1048576;
    private const int CacheSeconds = 3600;

    // Belgrade time, the same zone the pages use.
    private static readonly TimeZoneInfo PageTimeZone = TimeZoneInfo.FindSystemTimeZoneById("Central Europe Standard Time");

    public bool IsReusable { get { return true; } }

    public void ProcessRequest(HttpContext context)
    {
        HttpRequest request = context.Request;

        // Otherwise IIS replaces the API's 4xx/5xx JSON with its own error page.
        context.Response.TrySkipIisCustomErrors = true;

        string endpoint = request.PathInfo.TrimStart('/');
        try
        {
            if (request.HttpMethod == "GET" && endpoint == "competitions")
            {
                GetCompetitions(context);
            }
            else
            {
                context.Response.Cache.SetNoStore();
                WriteError(context, 404, "Not found.");
            }
        }
        catch (Exception ex)
        {
            LogError(context, endpoint, ex);
            context.Response.ClearContent();
            context.Response.Cache.SetNoStore();
            WriteError(context, 500, "Server error.");
        }
    }

    private void GetCompetitions(HttpContext context)
    {
        // Request.QueryString is avoided on purpose (as in choir-api.ashx): ASP.NET request validation cannot throw.
        System.Collections.Specialized.NameValueCollection query = HttpUtility.ParseQueryString(context.Request.Url.Query);

        DateTime fromDate;
        string from = query["from"];
        if (string.IsNullOrWhiteSpace(from))
        {
            fromDate = TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, PageTimeZone).Date.AddDays(-365);
        }
        else if (!DateTime.TryParseExact(from, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out fromDate))
        {
            context.Response.Cache.SetNoStore();
            WriteError(context, 400, "Parameter 'from' must be a date in yyyy-MM-dd format.");
            return;
        }

        DateTime? toDate = null;
        string to = query["to"];
        if (!string.IsNullOrWhiteSpace(to))
        {
            DateTime parsedTo;
            if (!DateTime.TryParseExact(to, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out parsedTo))
            {
                context.Response.Cache.SetNoStore();
                WriteError(context, 400, "Parameter 'to' must be a date in yyyy-MM-dd format.");
                return;
            }
            toDate = parsedTo;
        }

        if (toDate.HasValue && toDate.Value < fromDate)
        {
            context.Response.Cache.SetNoStore();
            WriteError(context, 400, "Parameter 'to' must not be earlier than 'from'.");
            return;
        }

        List<Dictionary<string, object>> competitions = new List<Dictionary<string, object>>();
        Dictionary<int, Dictionary<string, object>> byId = new Dictionary<int, Dictionary<string, object>>();
        DateTime? maxUpdatedAt = null;

        using (SqlConnection connection = OpenConnection(context))
        using (SqlCommand command = new SqlCommand("dbo.sp_GetPublishedCompetitions", connection))
        {
            command.CommandType = CommandType.StoredProcedure;
            command.Parameters.Add("@From", SqlDbType.Date).Value = fromDate;
            command.Parameters.Add("@To", SqlDbType.Date).Value = toDate.HasValue ? (object)toDate.Value : DBNull.Value;

            using (SqlDataReader reader = command.ExecuteReader())
            {
                while (reader.Read())
                {
                    Dictionary<string, object> competition = new Dictionary<string, object>();
                    competition["id"] = (int)reader["Id"];
                    competition["name"] = (string)reader["Name"];
                    competition["description"] = reader["Description"] as string;
                    competition["type"] = (string)reader["TypeName"];
                    competition["startDate"] = FormatDate(reader["StartDate"]);
                    competition["registrationDeadline"] = FormatDate(reader["RegistrationDeadline"]);

                    string iso = reader["CountryIsoCode"] as string;
                    if (iso != null)
                    {
                        Dictionary<string, object> country = new Dictionary<string, object>();
                        country["code"] = iso.Trim();
                        country["name"] = reader["CountryName"] as string;
                        competition["country"] = country;
                    }
                    else
                    {
                        competition["country"] = null;
                    }

                    competition["city"] = reader["City"] as string;
                    competition["distances"] = new List<object>();
                    competition["links"] = new List<object>();
                    competition["source"] = MapSource((int)reader["SourceId"]);
                    competition["cancelled"] = (bool)reader["Cancelled"];

                    competitions.Add(competition);
                    byId[(int)competition["id"]] = competition;

                    DateTime updatedAt = (DateTime)reader["UpdatedAt"];
                    if (!maxUpdatedAt.HasValue || updatedAt > maxUpdatedAt.Value)
                    {
                        maxUpdatedAt = updatedAt;
                    }
                }

                if (reader.NextResult())
                {
                    while (reader.Read())
                    {
                        Dictionary<string, object> owner;
                        if (byId.TryGetValue((int)reader["CompetitionId"], out owner))
                        {
                            Dictionary<string, object> distance = new Dictionary<string, object>();
                            distance["km"] = reader["DistanceKm"] == DBNull.Value ? null : (object)(decimal)reader["DistanceKm"];
                            distance["elevationGainM"] = reader["ElevationGainM"] == DBNull.Value ? null : (object)(int)reader["ElevationGainM"];
                            distance["startDate"] = FormatDate(reader["StartDate"]);
                            distance["description"] = reader["Description"] as string;
                            ((List<object>)owner["distances"]).Add(distance);
                        }
                    }
                }

                if (reader.NextResult())
                {
                    while (reader.Read())
                    {
                        Dictionary<string, object> link = MapLink((int)reader["ContactTypeId"], (string)reader["Value"]);
                        Dictionary<string, object> owner;
                        if (link != null && byId.TryGetValue((int)reader["CompetitionId"], out owner))
                        {
                            ((List<object>)owner["links"]).Add(link);
                        }
                    }
                }
            }
        }

        Dictionary<string, object> body = new Dictionary<string, object>();
        body["updatedAt"] = maxUpdatedAt.HasValue
            ? DateTime.SpecifyKind(maxUpdatedAt.Value, DateTimeKind.Utc).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture)
            : null;
        body["competitions"] = competitions;

        // The list is public and the same for everybody, so browsers and proxies may keep it for an hour.
        context.Response.Cache.SetCacheability(HttpCacheability.Public);
        context.Response.Cache.SetMaxAge(TimeSpan.FromSeconds(CacheSeconds));
        WriteJson(context, 200, body);
    }

    private static string FormatDate(object value)
    {
        return value == DBNull.Value
            ? null
            : ((DateTime)value).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    }

    private static string MapSource(int sourceId)
    {
        switch (sourceId)
        {
            case 2: return "itra.run";
            case 3: return "trka.rs";
            case 4: return "runtrace.net";
            default: return null;
        }
    }

    private static Dictionary<string, object> MapLink(int contactTypeId, string value)
    {
        string trimmed = value.Trim();
        if (trimmed.Length == 0)
        {
            return null;
        }

        switch (contactTypeId)
        {
            case 1: return MapWebLink("website", trimmed);
            case 2: return MapWebLink("facebook", trimmed);
            case 3: return MapWebLink("instagram", trimmed);
            case 4:
                string url = trimmed.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase) ? trimmed : "mailto:" + trimmed;
                return CreateLink("email", url);
            default: return null;
        }
    }

    // Only http(s) links are passed on; the page puts them into href.
    private static Dictionary<string, object> MapWebLink(string type, string url)
    {
        bool isWeb = url.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
            || url.StartsWith("https://", StringComparison.OrdinalIgnoreCase);
        return isWeb ? CreateLink(type, url) : null;
    }

    private static Dictionary<string, object> CreateLink(string type, string url)
    {
        Dictionary<string, object> link = new Dictionary<string, object>();
        link["type"] = type;
        link["url"] = url;
        return link;
    }

    private static string LoadConnectionString(HttpContext context)
    {
        string path = context.Server.MapPath(ConfigFile);
        if (!File.Exists(path))
        {
            throw new InvalidOperationException("App_Data/run-balkan.config.json is missing.");
        }
        object parsed = new JavaScriptSerializer().DeserializeObject(File.ReadAllText(path, Encoding.UTF8));
        Dictionary<string, object> config = parsed as Dictionary<string, object>;
        object value;
        string text = config != null && config.TryGetValue("connectionString", out value) ? value as string : null;
        if (string.IsNullOrWhiteSpace(text))
        {
            throw new InvalidOperationException("connectionString is missing or empty in App_Data/run-balkan.config.json.");
        }
        return text.Trim();
    }

    private static SqlConnection OpenConnection(HttpContext context)
    {
        string text = LoadConnectionString(context);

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

    private static void WriteJson(HttpContext context, int status, object value)
    {
        HttpResponse response = context.Response;
        response.StatusCode = status;
        response.ContentType = "application/json";
        response.ContentEncoding = Encoding.UTF8;
        JavaScriptSerializer serializer = new JavaScriptSerializer();
        serializer.MaxJsonLength = int.MaxValue;
        response.Write(serializer.Serialize(value));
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
