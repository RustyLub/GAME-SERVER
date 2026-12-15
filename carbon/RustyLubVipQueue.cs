using System;
using System.Collections.Generic;
using Newtonsoft.Json;
using Oxide.Core;
using Oxide.Core.Libraries;

namespace Oxide.Plugins
{
    [Info("RustyLubVipQueue", "Rusty.Lub", "1.1.0")]
    [Description("Carbon bridge for Rusty.Lub VIP Queue Pass Beta: queue grants and automatic expiry.")]
    public class RustyLubVipQueue : RustPlugin
    {
        private PluginConfig _config;
        private Timer _pollTimer;
        private bool _polling;
        private readonly HashSet<string> _processing = new HashSet<string>();

        private class PluginConfig
        {
            public string ApiBaseUrl = "https://rustylub-auth.onrender.com";
            public string SharedSecret = "SET_THE_SAME_32_PLUS_CHARACTER_SECRET_AS_CARBON_SYNC_SECRET";
            public int PollIntervalSeconds = 15;
        }

        private class JobResponse { public List<VipJob> jobs = new List<VipJob>(); }
        private class VipJob
        {
            public string id;
            public string type;
            public string steamId64;
            public string leaseToken;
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
            if (_config.PollIntervalSeconds < 10 || _config.PollIntervalSeconds > 300)
                _config.PollIntervalSeconds = 15;
            SaveConfig();
        }

        protected override void SaveConfig() { Config.WriteObject(_config, true); }

        private void OnServerInitialized()
        {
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
                _config.SharedSecret.Length < 32 ||
                _config.SharedSecret.StartsWith("SET_THE_SAME_"))
            {
                PrintError("Set SharedSecret to the same random secret (at least 32 characters) as CARBON_SYNC_SECRET. VIP delivery is disabled.");
                return;
            }

            _pollTimer = timer.Every(_config.PollIntervalSeconds, PollQueue);
            timer.Once(3f, PollQueue);
            Puts("VIP Queue Pass Beta Carbon bridge started. Poll interval: " + _config.PollIntervalSeconds + " seconds.");
        }

        private void Unload()
        {
            _pollTimer?.Destroy();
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

        private void PollQueue()
        {
            if (_polling) return;
            _polling = true;
            var url = _config.ApiBaseUrl.TrimEnd('/') + "/internal/carbon/jobs";
            webrequest.Enqueue(url, null, (code, response) =>
            {
                _polling = false;
                if (code != 200 || string.IsNullOrEmpty(response))
                {
                    if (code != 204) PrintWarning("VIP queue poll failed: HTTP " + code);
                    return;
                }
                try
                {
                    var result = JsonConvert.DeserializeObject<JobResponse>(response);
                    if (result?.jobs == null) return;
                    foreach (var job in result.jobs)
                    {
                        if (job == null || string.IsNullOrEmpty(job.id) || string.IsNullOrEmpty(job.leaseToken)) continue;
                        var key = job.type + ":" + job.id;
                        if (_processing.Contains(key)) continue;
                        _processing.Add(key);
                        ProcessJob(job, key);
                    }
                }
                catch (Exception ex) { PrintError("Could not parse VIP queue response: " + ex.Message); }
            }, this, RequestMethod.GET, AuthHeaders(), 15f);
        }

        private void ProcessJob(VipJob job, string key)
        {
            if (!IsValidSteamId64(job.steamId64))
            {
                SendAcknowledgement(job, key, false, "Invalid SteamID64.");
                return;
            }
            try
            {
                if (job.type == "grant")
                {
                    server.Command("global.skipqueueid", job.steamId64, "Rusty.Lub VIP", "VIP Queue Pass Beta");
                    server.Command("server.writecfg");
                }
                else if (job.type == "expire")
                {
                    server.Command("global.removeskipqueue", job.steamId64);
                    server.Command("server.writecfg");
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
                    PrintWarning("VIP acknowledgement failed: HTTP " + code + ". Backend will retry after the lease expires.");
                    return;
                }
                if (success) Puts("VIP Queue Pass " + job.type + " submitted for " + job.steamId64 + ".");
                else PrintWarning("VIP Queue Pass job failed for " + job.steamId64 + ": " + message);
            }, this, RequestMethod.POST, new Dictionary<string, string>
            {
                ["Authorization"] = "Bearer " + _config.SharedSecret,
                ["Content-Type"] = "application/json"
            }, 15f);
        }
    }
}
