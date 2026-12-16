using System;
using System.Collections.Generic;
using Newtonsoft.Json;
using Oxide.Core.Libraries;

namespace Oxide.Plugins
{
    [Info("F7ReportBridge", "Rusty.Lub", "1.0.0")]
    [Description("Forwards Rust F7 player reports to the Rusty.Lub moderation panel.")]
    public class F7ReportBridge : RustPlugin
    {
        private PluginConfig _config;

        private class PluginConfig
        {
            public string WebhookUrl = "https://rustylub-auth.onrender.com/api/integrations/rust/f7-report";
            public string ServerToken = "CHANGE_ME";
            public float TimeoutSeconds = 10f;
        }

        protected override void LoadDefaultConfig()
        {
            _config = new PluginConfig();
            SaveConfig();
        }

        protected override void LoadConfig()
        {
            base.LoadConfig();
            _config = Config.ReadObject<PluginConfig>() ?? new PluginConfig();
            if (string.IsNullOrWhiteSpace(_config.WebhookUrl))
                _config.WebhookUrl = "https://rustylub-auth.onrender.com/api/integrations/rust/f7-report";
            if (_config.TimeoutSeconds < 3f || _config.TimeoutSeconds > 30f)
                _config.TimeoutSeconds = 10f;
            SaveConfig();
        }

        protected override void SaveConfig() => Config.WriteObject(_config, true);

        private object OnPlayerReported(BasePlayer reporter, string targetName, string targetId, string subject, string message, string type)
        {
            if (reporter == null || string.IsNullOrWhiteSpace(targetId) || string.IsNullOrWhiteSpace(_config.ServerToken))
                return null;

            ulong targetSteamId;
            if (!ulong.TryParse(targetId, out targetSteamId) || targetSteamId < 76561197960265728UL)
                return null;

            var payload = new Dictionary<string, object>
            {
                ["reporterName"] = reporter.displayName ?? "Unknown",
                ["reporterSteamId"] = reporter.UserIDString,
                ["targetName"] = targetName ?? "Unknown",
                ["targetSteamId"] = targetId,
                ["subject"] = subject ?? "No subject",
                ["message"] = message ?? "",
                ["reportType"] = type ?? "Unknown"
            };

            var headers = new Dictionary<string, string>
            {
                ["Content-Type"] = "application/json",
                ["X-Server-Token"] = _config.ServerToken
            };

            webrequest.Enqueue(
                _config.WebhookUrl,
                JsonConvert.SerializeObject(payload),
                (code, response) =>
                {
                    if (code != 201)
                        PrintWarning($"F7 report forwarding failed (HTTP {code}).");
                },
                this,
                RequestMethod.POST,
                headers,
                _config.TimeoutSeconds
            );

            return null;
        }
    }
}
