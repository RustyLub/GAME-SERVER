using System;
using System.Collections.Generic;
using System.Globalization;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using HarmonyLib;
using Oxide.Core;
using Oxide.Core.Libraries;
using Oxide.Core.Plugins;

namespace Oxide.Plugins
{
    [Info("RustyLubVipQueue", "Rusty.Lub", "1.4.1")]
    [Description("Carbon bridge for temporary and permanent Rusty.Lub VIP Queue Pass grants, manual revocation and automatic expiry.")]
    public class RustyLubVipQueue : RustPlugin
    {
        private static RustyLubVipQueue _instance;
        private PluginConfig _config;
        private Timer _pollTimer;
        private Timer _localExpiryTimer;
        private bool _polling;
        private int _pollFailures;
        private readonly HashSet<string> _processing = new HashSet<string>();
        private Dictionary<string, VipRecord> _records = new Dictionary<string, VipRecord>();

        private class VipRecord
        {
            public string steamId64;
            public string orderId;
            public long expiresAtUnixMs;
            public bool permanent;
        }

        private class PluginConfig
        {
            public string ApiBaseUrl = "https://rustylub-auth.onrender.com";
            public string SharedSecret = "SET_A_RANDOM_SECRET_OF_AT_LEAST_32_CHARACTERS";
            public int PollIntervalSeconds = 60;
            public string VipChatNameColor = "#FFD700";
        }

        private class JobResponse { public List<VipJob> jobs = new List<VipJob>(); public List<VipRecordDto> active = new List<VipRecordDto>(); public bool stale; public int retryAfterSeconds; }
        private class VipRecordDto
        {
            public string steamId64;
            public string orderId;
            public string expiresAt;
            public bool permanent;
        }

        private class VipJob
        {
            public string id;
            public string type;
            public string steamId64;
            public string leaseToken;
            public string orderId;
            public string expiresAt;
            public bool permanent;
            public string reason;
            public string actionType;
        }
        private class AckPayload
        {
            public string type;
            public string id;
            public string leaseToken;
            public bool success;
            public string message;
        }

        protected override void LoadDefaultConfig()
        {
            _config = new PluginConfig();
            SaveConfig();
        }

        protected override void LoadConfig()
        {
            base.LoadConfig();
            try
            {
                _config = Config.ReadObject<PluginConfig>();
                if (_config == null) throw new Exception("Configuration is empty.");
            }
            catch (Exception ex)
            {
                PrintError("Could not read configuration: " + ex.Message);
                _config = new PluginConfig();
            }
            if (_config == null) _config = new PluginConfig();
            if (_config.PollIntervalSeconds < 30 || _config.PollIntervalSeconds > 300)
                _config.PollIntervalSeconds = 60;
            SaveConfig();
        }

        protected override void SaveConfig() { Config.WriteObject(_config, true); }

        private void Init()
        {
            _instance = this;
            LoadRecords();
        }

        private void LoadRecords()
        {
            try
            {
                _records = Interface.Oxide.DataFileSystem.ReadObject<Dictionary<string, VipRecord>>(Name)
                    ?? new Dictionary<string, VipRecord>();
            }
            catch (Exception ex)
            {
                _records = new Dictionary<string, VipRecord>();
                PrintError("Could not restore the local VIP records: " + ex.Message);
            }
        }

        private bool SaveRecords()
        {
            try
            {
                Interface.Oxide.DataFileSystem.WriteObject(Name, _records);
                return true;
            }
            catch (Exception ex)
            {
                PrintError("Could not save the local VIP records: " + ex.Message);
                return false;
            }
        }

        private long ParseExpiry(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) return 0;
            DateTimeOffset parsed;
            if (!DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out parsed))
                return 0;
            return parsed.ToUnixTimeMilliseconds();
        }

        private void RestoreRecords()
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var changed = false;
            var hasCommands = false;
            foreach (var steamId64 in new List<string>(_records.Keys))
            {
                VipRecord record;
                if (!_records.TryGetValue(steamId64, out record) || !IsValidSteamId64(steamId64) ||
                    record == null || (!record.permanent && record.expiresAtUnixMs <= now))
                {
                    if (IsValidSteamId64(steamId64))
                    {
                        server.Command("global.removeskipqueue", steamId64);
                        hasCommands = true;
                    }
                    _records.Remove(steamId64);
                    changed = true;
                    continue;
                }

                server.Command("global.skipqueueid", steamId64, "Rusty.Lub VIP", "VIP Queue Pass");
                hasCommands = true;
            }

            if (hasCommands) server.Command("server.writecfg");
            if (changed) SaveRecords();
            Puts("Restored " + _records.Count + " active VIP Queue Pass record(s) from Carbon data storage.");
        }

        private void OnServerInitialized()
        {
            RestoreRecords();
            Puts("VIP chat name color override is enabled through Carbon. Active VIP color takes priority over admin/owner chat color.");
            _localExpiryTimer = timer.Every(30f, ExpireLocalRecords);
            if (string.IsNullOrWhiteSpace(_config.ApiBaseUrl) ||
                !Uri.TryCreate(_config.ApiBaseUrl, UriKind.Absolute, out var apiUri) ||
                apiUri.Scheme != Uri.UriSchemeHttps ||
                !apiUri.Host.Equals("rustylub-auth.onrender.com", StringComparison.OrdinalIgnoreCase) ||
                apiUri.AbsolutePath != "/" || !string.IsNullOrEmpty(apiUri.Query) ||
                !string.IsNullOrEmpty(apiUri.UserInfo))
            {
                PrintError("ApiBaseUrl must be the trusted HTTPS backend origin https://rustylub-auth.onrender.com.");
                return;
            }
            if (string.IsNullOrWhiteSpace(_config.SharedSecret) ||
                _config.SharedSecret.Length < 32 || _config.SharedSecret.StartsWith("SET_A_RANDOM_") ||
                _config.SharedSecret.StartsWith("SET_THE_SAME_"))
            {
                PrintError("Set SharedSecret to the same random secret (at least 32 characters) as CARBON_SYNC_SECRET. VIP delivery is disabled.");
                return;
            }

            SchedulePoll(3f);
            Puts("VIP Queue Pass Carbon bridge started. Poll interval: " + _config.PollIntervalSeconds + " seconds.");
        }

        private void Unload()
        {
            if (_instance == this) _instance = null;
            _pollTimer?.Destroy();
            _localExpiryTimer?.Destroy();
            _processing.Clear();
        }

        private Dictionary<string, string> AuthHeaders()
        {
            return new Dictionary<string, string> { ["Authorization"] = "Bearer " + _config.SharedSecret };
        }

        private bool IsValidSteamId64(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length != 17) return false;
            for (var i = 0; i < value.Length; i++)
                if (value[i] < '0' || value[i] > '9') return false;
            if (!ulong.TryParse(value, out var id)) return false;
            return id >= 76561197960265728UL && id <= 76561202255233023UL;
        }

        private bool IsValidOrderId(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length > 128) return false;
            for (var i = 0; i < value.Length; i++)
            {
                var c = value[i];
                if (!((c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') ||
                    (c >= 'a' && c <= 'z') || c == '-' || c == '_'))
                    return false;
            }
            return true;
        }

        private void SchedulePoll(float seconds)
        {
            _pollTimer?.Destroy();
            _pollTimer = timer.Once(Math.Max(1f, seconds), PollQueue);
        }

        private void ScheduleRetryPoll()
        {
            _pollFailures++;
            var multiplier = Math.Pow(2, Math.Min(_pollFailures - 1, 3));
            var delay = Math.Min(300f, _config.PollIntervalSeconds * (float)multiplier);
            SchedulePoll(delay);
        }

        private void PollQueue()
        {
            if (_polling)
            {
                SchedulePoll(5f);
                return;
            }
            _polling = true;
            var url = _config.ApiBaseUrl.TrimEnd('/') + "/internal/carbon/jobs";
            webrequest.Enqueue(url, null, (code, response) =>
            {
                _polling = false;
                if (code != 200 || string.IsNullOrEmpty(response))
                {
                    if (_pollFailures == 0 || (_pollFailures + 1) % 5 == 0)
                        PrintWarning("VIP queue poll failed: HTTP " + code + ". Retrying with backoff.");
                    ScheduleRetryPoll();
                    return;
                }
                try
                {
                    var responseObject = JObject.Parse(response);
                    if (responseObject["jobs"]?.Type != JTokenType.Array ||
                        responseObject["active"]?.Type != JTokenType.Array ||
                        responseObject["stale"]?.Type != JTokenType.Boolean)
                        throw new Exception("Backend returned an incomplete VIP synchronization payload.");

                    var result = responseObject.ToObject<JobResponse>();
                    if (result == null || result.jobs == null || result.active == null)
                        throw new Exception("Backend returned an empty VIP synchronization payload.");
                    if (!ValidateJobs(result.jobs))
                        throw new Exception("Backend returned an invalid VIP job. Local VIP records were left unchanged.");
                    if (!result.stale && !ValidateActiveSnapshot(result.active))
                        throw new Exception("Backend returned an invalid active VIP snapshot. Local VIP records were left unchanged.");

                    foreach (var job in result.jobs)
                    {
                        var key = job.type + ":" + job.id;
                        if (_processing.Contains(key)) continue;
                        _processing.Add(key);
                        ProcessJob(job, key);
                    }

                    if (result.stale)
                    {
                        if (_pollFailures == 0 || (_pollFailures + 1) % 5 == 0)
                            PrintWarning("VIP backend returned a stale Firestore snapshot. Keeping local VIP records unchanged and backing off.");
                        ScheduleRetryPoll();
                        return;
                    }

                    SyncActiveRecords(result.active ?? new List<VipRecordDto>(), result.jobs ?? new List<VipJob>());
                    _pollFailures = 0;
                    SchedulePoll(_config.PollIntervalSeconds);
                }
                catch (Exception ex)
                {
                    PrintError("Could not process VIP queue response: " + ex.Message);
                    ScheduleRetryPoll();
                }
            }, this, RequestMethod.GET, AuthHeaders(), 15f);
        }

        private void ExpireLocalRecords()
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var changed = false;
            foreach (var steamId64 in new List<string>(_records.Keys))
            {
                VipRecord record;
                if (_records.TryGetValue(steamId64, out record) && record != null && !record.permanent &&
                    record.expiresAtUnixMs > 0 && record.expiresAtUnixMs <= now)
                {
                    server.Command("global.removeskipqueue", steamId64);
                    _records.Remove(steamId64);
                    changed = true;
                }
            }
            if (changed)
            {
                server.Command("server.writecfg");
                SaveRecords();
                Puts("Expired local VIP Queue Pass records were removed.");
            }
        }

        private bool ValidateJobs(List<VipJob> jobs)
        {
            if (jobs == null) return false;
            foreach (var job in jobs)
            {
                if (job == null || string.IsNullOrWhiteSpace(job.id) ||
                    string.IsNullOrWhiteSpace(job.leaseToken) ||
                    !IsValidSteamId64(job.steamId64) || !IsValidOrderId(job.orderId) ||
                    (job.type != "grant" && job.type != "expire"))
                    return false;

                if (job.type == "grant" && !job.permanent && ParseExpiry(job.expiresAt) <= 0)
                    return false;
            }
            return true;
        }

        private bool ValidateActiveSnapshot(List<VipRecordDto> active)
        {
            if (active == null) return false;
            foreach (var item in active)
            {
                if (item == null || !IsValidSteamId64(item.steamId64) || !IsValidOrderId(item.orderId))
                    return false;
                if (!item.permanent && ParseExpiry(item.expiresAt) <= 0)
                    return false;
            }
            return true;
        }


        private void SyncActiveRecords(List<VipRecordDto> active, List<VipJob> jobs)
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var keep = new HashSet<string>();
            foreach (var item in active)
            {
                if (item == null || !IsValidSteamId64(item.steamId64) || !IsValidOrderId(item.orderId)) continue;
                if (item.permanent || ParseExpiry(item.expiresAt) > now) keep.Add(item.steamId64);
            }
            var pendingGrantIds = new HashSet<string>();
            foreach (var job in jobs)
            {
                if (job != null && job.type == "grant" && IsValidSteamId64(job.steamId64))
                {
                    keep.Add(job.steamId64);
                    pendingGrantIds.Add(job.steamId64);
                }
            }

            var changed = false;
            var hasCommands = false;
            foreach (var steamId64 in new List<string>(_records.Keys))
            {
                if (keep.Contains(steamId64)) continue;
                server.Command("global.removeskipqueue", steamId64);
                _records.Remove(steamId64);
                changed = true;
                hasCommands = true;
            }

            foreach (var item in active)
            {
                if (item == null || !IsValidSteamId64(item.steamId64) || !IsValidOrderId(item.orderId)) continue;
                if (pendingGrantIds.Contains(item.steamId64)) continue;
                var expiry = item.permanent ? long.MaxValue : ParseExpiry(item.expiresAt);
                if (!item.permanent && expiry <= now) continue;
                VipRecord current;
                if (_records.TryGetValue(item.steamId64, out current) && current != null &&
                    current.orderId == item.orderId && current.expiresAtUnixMs == expiry) continue;

                server.Command("global.skipqueueid", item.steamId64, "Rusty.Lub VIP", "VIP Queue Pass");
                _records[item.steamId64] = new VipRecord
                {
                    steamId64 = item.steamId64,
                    orderId = item.orderId,
                    expiresAtUnixMs = expiry,
                    permanent = item.permanent
                };
                changed = true;
                hasCommands = true;
            }

            if (hasCommands) server.Command("server.writecfg");
            if (changed && !SaveRecords()) PrintError("Active VIP reconciliation could not be saved to Carbon data storage.");
        }

        private bool IsActiveVip(string steamId64)
        {
            VipRecord record;
            return IsValidSteamId64(steamId64) &&
                _records.TryGetValue(steamId64, out record) && record != null &&
                (record.permanent || record.expiresAtUnixMs > DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        }

        private void ProcessJob(VipJob job, string key)
        {
            if (!IsValidSteamId64(job.steamId64))
            {
                SendAcknowledgement(job, key, false, "Invalid SteamID64.");
                return;
            }
            if (!IsValidOrderId(job.orderId))
            {
                SendAcknowledgement(job, key, false, "Invalid VIP order identity.");
                return;
            }
            try
            {
                Puts("Processing VIP " + (job.permanent ? "permanent " : "") + job.type + " for " +
                    job.steamId64 + " (job " + job.id + ", order " + job.orderId + ").");
                if (job.type == "grant")
                {
                    var expiry = job.permanent ? long.MaxValue : ParseExpiry(job.expiresAt);
                    if (!job.permanent && expiry <= DateTimeOffset.UtcNow.ToUnixTimeMilliseconds())
                    {
                        SendAcknowledgement(job, key, false, "The entitlement expiry is missing or already elapsed.");
                        return;
                    }
                    server.Command("global.skipqueueid", job.steamId64, "Rusty.Lub VIP", "VIP Queue Pass");
                    server.Command("server.writecfg");
                    _records[job.steamId64] = new VipRecord
                    {
                        steamId64 = job.steamId64,
                        orderId = job.orderId,
                        expiresAtUnixMs = expiry,
                        permanent = job.permanent
                    };
                    if (!SaveRecords())
                    {
                        SendAcknowledgement(job, key, false, "Could not persist the VIP record on the game server.");
                        return;
                    }
                    Puts("VIP record saved for " + job.steamId64 + (job.permanent ? " (permanent)." :
                        " (expires " + job.expiresAt + ")."));
                }
                else if (job.type == "expire")
                {
                    server.Command("global.removeskipqueue", job.steamId64);
                    server.Command("server.writecfg");
                    _records.Remove(job.steamId64);
                    if (!SaveRecords())
                    {
                        SendAcknowledgement(job, key, false, "Could not persist VIP expiry on the game server.");
                        return;
                    }
                }
                else
                {
                    SendAcknowledgement(job, key, false, "Unsupported Carbon job type.");
                    return;
                }
                SendAcknowledgement(job, key, true, "Rust queue command submitted.");
            }
            catch (Exception ex) { SendAcknowledgement(job, key, false, ex.Message); }
        }

        // Override Rust's native chat name-color resolver. Active VIP color wins over admin/owner color.
        [AutoPatch]
        [HarmonyPatch(typeof(ConVar.Chat), "GetNameColor", new Type[] { typeof(ulong), typeof(BasePlayer) })]
        public class VipChatNameColorPatch
        {
            public static void Postfix(ulong userId, BasePlayer player, ref string __result)
            {
                var plugin = _instance;
                if (plugin == null || player == null) return;
                if (plugin.IsActiveVip(player.UserIDString))
                    __result = plugin._config.VipChatNameColor;
            }
        }

        private void SendAcknowledgement(VipJob job, string key, bool success, string message)
        {
            var payload = new AckPayload
            {
                type = job.type, id = job.id, leaseToken = job.leaseToken,
                success = success, message = message
            };
            var body = JsonConvert.SerializeObject(payload);
            var url = _config.ApiBaseUrl.TrimEnd('/') + "/internal/carbon/ack";
            webrequest.Enqueue(url, body, (code, response) =>
            {
                _processing.Remove(key);
                if (code != 200)
                {
                    PrintWarning("VIP acknowledgement failed: HTTP " + code + " for " + job.steamId64 +
                        ". Response: " + (response ?? "empty") + ". Backend will retry after the lease expires.");
                    return;
                }
                if (success) Puts("VIP Queue Pass " + job.type + " acknowledged for " + job.steamId64 +
                    (job.permanent ? " (permanent)." : "."));
                else PrintWarning("VIP Queue Pass job failed for " + job.steamId64 + ": " + message);
            }, this, RequestMethod.POST, new Dictionary<string, string>
            {
                ["Authorization"] = "Bearer " + _config.SharedSecret,
                ["Content-Type"] = "application/json"
            }, 15f);
        }
    }
}
