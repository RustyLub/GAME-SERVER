using System;
using System.Collections.Generic;
using Newtonsoft.Json;
using Oxide.Core;
using Oxide.Core.Libraries;
using UnityEngine;

namespace Oxide.Plugins
{
    [Info("RustyLubPlayerStats", "Rusty.Lub", "1.0.0")]
    [Description("Collects public player statistics for the Rusty.Lub website.")]
    public class RustyLubPlayerStats : RustPlugin
    {
        private PluginConfig _config;
        private readonly Dictionary<ulong, DateTime> _sessions = new Dictionary<ulong, DateTime>();
        private readonly Dictionary<ulong, GatherBuffer> _gatherBuffer = new Dictionary<ulong, GatherBuffer>();
        private List<Dictionary<string, object>> _queue = new List<Dictionary<string, object>>();
        private Timer _queueTimer;
        private Timer _gatherTimer;
        private bool _sending;
        private DateTime _lastWipeStartUtc = DateTime.MinValue;

        private class GatherBuffer
        {
            public string DisplayName;
            public int Amount;
        }

        private class PluginConfig
        {
            [JsonProperty("Stats API endpoint")]
            public string Endpoint = "https://YOUR-BACKEND-URL/internal/rust-stats/event";

            [JsonProperty("Ingestion secret")]
            public string Secret = "CHANGE_ME_TO_A_LONG_RANDOM_SECRET";

            [JsonProperty("Queue retry interval seconds")]
            public float RetryInterval = 15f;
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
            if (string.IsNullOrWhiteSpace(_config.Endpoint) || string.IsNullOrWhiteSpace(_config.Secret))
                PrintWarning("Set the Stats API endpoint and ingestion secret in the plugin config.");
        }

        protected override void SaveConfig() => Config.WriteObject(_config, true);

        private bool IsValidSteamId(ulong id)
        {
            return id >= 76561197960265728UL && id <= 76561202255233023UL;
        }

        private void Init()
        {
            try
            {
                _queue = Interface.Oxide.DataFileSystem.ReadObject<List<Dictionary<string, object>>>(Name) ?? new List<Dictionary<string, object>>();
            }
            catch
            {
                _queue = new List<Dictionary<string, object>>();
            }
        }

        private void OnNewSave(string filename)
        {
            var now = DateTime.UtcNow;
            if ((now - _lastWipeStartUtc).TotalMinutes < 10) return;
            var moscow = now.AddHours(3);
            // Global wipe follows the monthly game update: first Thursday, possibly finishing after midnight.
            var isGlobal = (moscow.DayOfWeek == DayOfWeek.Thursday && moscow.Day <= 7)
                || (moscow.DayOfWeek == DayOfWeek.Friday && moscow.Day >= 2 && moscow.Day <= 8 && moscow.Hour < 6);
            StartWipePeriod(isGlobal ? "global" : "map");
        }

        private void OnServerInitialized()
        {
            foreach (var player in BasePlayer.activePlayerList)
                if (player != null && IsValidSteamId(player.userID))
                    _sessions[player.userID] = DateTime.UtcNow;

            _queueTimer = timer.Every(Mathf.Clamp(_config.RetryInterval, 5f, 120f), ProcessQueue);
            _gatherTimer = timer.Every(300f, FlushGatherBuffer);
            ProcessQueue();
        }

        private void Unload()
        {
            FlushGatherBuffer();
            foreach (var pair in _sessions)
            {
                var player = BasePlayer.FindByID(pair.Key);
                if (player != null) SaveSession(player, pair.Value);
            }
            _sessions.Clear();
            _queueTimer?.Destroy();
            _gatherTimer?.Destroy();
            SaveQueue();
        }

        private void OnPlayerConnected(BasePlayer player)
        {
            if (player == null || !IsValidSteamId(player.userID)) return;
            _sessions[player.userID] = DateTime.UtcNow;
        }

        private void OnPlayerDisconnected(BasePlayer player, string reason)
        {
            if (player == null || !IsValidSteamId(player.userID)) return;
            DateTime started;
            if (_sessions.TryGetValue(player.userID, out started))
            {
                SaveSession(player, started);
                _sessions.Remove(player.userID);
            }
        }

        private void OnServerSave()
        {
            FlushGatherBuffer();
            var now = DateTime.UtcNow;
            foreach (var pair in new Dictionary<ulong, DateTime>(_sessions))
            {
                var player = BasePlayer.FindByID(pair.Key);
                if (player == null) continue;
                SaveSession(player, pair.Value, now);
                _sessions[pair.Key] = now;
            }
        }

        private void SaveSession(BasePlayer player, DateTime started, DateTime? ended = null)
        {
            var seconds = (int)Math.Floor(((ended ?? DateTime.UtcNow) - started).TotalSeconds);
            if (seconds < 1) return;
            EnqueueEvent("session_end", new Dictionary<string, object>
            {
                ["playerId"] = player.userID.ToString(),
                ["displayName"] = player.displayName,
                ["seconds"] = Math.Min(seconds, 604800)
            });
        }

        private void OnEntityDeath(BaseCombatEntity entity, HitInfo info)
        {
            var victim = entity as BasePlayer;
            if (victim == null || !IsValidSteamId(victim.userID)) return;

            var attacker = info == null ? null : info.InitiatorPlayer;
            if (attacker != null && IsValidSteamId(attacker.userID) && attacker.userID != victim.userID)
            {
                EnqueueEvent("player_kill", new Dictionary<string, object>
                {
                    ["playerId"] = attacker.userID.ToString(),
                    ["displayName"] = attacker.displayName,
                    ["victimId"] = victim.userID.ToString(),
                    ["victimName"] = victim.displayName
                });
            }
            else
            {
                EnqueueEvent("player_death", new Dictionary<string, object>
                {
                    ["playerId"] = victim.userID.ToString(),
                    ["displayName"] = victim.displayName
                });
            }
        }

        private void OnDispenserGather(ResourceDispenser dispenser, BasePlayer player, Item item)
        {
            RecordGather(player, item);
        }

        private void OnCollectiblePickup(CollectibleEntity collectible, BasePlayer player)
        {
            if (collectible == null || player == null || !IsValidSteamId(player.userID)) return;
            var amount = 0;
            if (collectible.itemList != null)
                foreach (var itemAmount in collectible.itemList)
                    if (itemAmount != null) amount += Mathf.CeilToInt(itemAmount.amount);
            RecordGather(player, amount);
        }

        private void RecordGather(BasePlayer player, Item item)
        {
            if (item == null) return;
            RecordGather(player, item.amount);
        }

        private void RecordGather(BasePlayer player, int amount)
        {
            if (player == null || !IsValidSteamId(player.userID) || amount < 1) return;
            GatherBuffer buffer;
            if (!_gatherBuffer.TryGetValue(player.userID, out buffer))
                _gatherBuffer[player.userID] = buffer = new GatherBuffer { DisplayName = player.displayName };
            buffer.DisplayName = player.displayName;
            buffer.Amount = Math.Min(100000000, buffer.Amount + amount);
        }

        private void FlushGatherBuffer()
        {
            if (_gatherBuffer.Count == 0) return;
            var snapshot = new Dictionary<ulong, GatherBuffer>(_gatherBuffer);
            _gatherBuffer.Clear();
            foreach (var pair in snapshot)
            {
                if (pair.Value.Amount < 1) continue;
                EnqueueEvent("resource_gathered", new Dictionary<string, object>
                {
                    ["playerId"] = pair.Key.ToString(),
                    ["displayName"] = pair.Value.DisplayName,
                    ["amount"] = pair.Value.Amount
                });
            }
        }

        [ConsoleCommand("rustylubstats.startwipe")]
        private void StartWipe(ConsoleSystem.Arg arg)
        {
            if (arg.Connection != null && arg.Connection.authLevel < 2)
            {
                arg.ReplyWith("Permission denied.");
                return;
            }
            var kind = arg.GetString(0, "map").ToLowerInvariant() == "global" ? "global" : "map";
            StartWipePeriod(kind);
            arg.ReplyWith("Rusty.Lub stats: new " + kind + " wipe period queued.");
        }

        private void StartWipePeriod(string kind)
        {
            var now = DateTime.UtcNow;
            if ((now - _lastWipeStartUtc).TotalMinutes < 10) return;
            _lastWipeStartUtc = now;
            var wipeId = now.ToString("yyyyMMddHHmmss");
            var label = now.ToString("yyyy-MM-dd HH:mm") + " UTC";
            EnqueueEvent("wipe_start", new Dictionary<string, object>
            {
                ["wipeId"] = wipeId,
                ["wipeKind"] = kind,
                ["label"] = label
            });
        }

        private void EnqueueEvent(string type, Dictionary<string, object> values)
        {
            if (string.IsNullOrWhiteSpace(_config.Secret) || _config.Secret == "CHANGE_ME_TO_A_LONG_RANDOM_SECRET" ||
                string.IsNullOrWhiteSpace(_config.Endpoint) || _config.Endpoint.Contains("YOUR-BACKEND-URL"))
            {
                PrintWarning("Stats plugin is not configured. Event was not queued.");
                return;
            }

            var payload = new Dictionary<string, object>
            {
                ["eventId"] = Guid.NewGuid().ToString("N"),
                ["type"] = type
            };
            foreach (var pair in values) payload[pair.Key] = pair.Value;
            _queue.Add(payload);
            if (_queue.Count > 5000) _queue.RemoveAt(0);
            SaveQueue();
            ProcessQueue();
        }

        private void ProcessQueue()
        {
            if (_sending || _queue.Count == 0) return;
            if (string.IsNullOrWhiteSpace(_config.Secret) || _config.Secret == "CHANGE_ME_TO_A_LONG_RANDOM_SECRET") return;

            _sending = true;
            var payload = JsonConvert.SerializeObject(_queue[0]);
            var headers = new Dictionary<string, string>
            {
                ["Authorization"] = "Bearer " + _config.Secret,
                ["Content-Type"] = "application/json"
            };

            webrequest.Enqueue(_config.Endpoint, payload, (code, response) =>
            {
                _sending = false;
                if (code >= 200 && code < 300)
                {
                    if (_queue.Count > 0) _queue.RemoveAt(0);
                    SaveQueue();
                    ProcessQueue();
                }
                else
                {
                    PrintWarning("Stats API returned HTTP " + code + ". Event remains queued.");
                }
            }, this, RequestMethod.POST, headers, 10f);
        }

        private void SaveQueue()
        {
            Interface.Oxide.DataFileSystem.WriteObject(Name, _queue);
        }
    }
}