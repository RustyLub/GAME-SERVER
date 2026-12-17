using System;
using System.Collections.Generic;
using System.Globalization;
using Newtonsoft.Json;
using Oxide.Core;
using Oxide.Core.Libraries;
using UnityEngine;

namespace Oxide.Plugins
{
    [Info("RustyLubPlayerStats", "Rusty.Lub", "2.1.0")]
    [Description("Collects Rust player statistics and reliably sends them to the Rusty.Lub website.")]
    public class RustyLubPlayerStats : RustPlugin
    {
        private const int BatchSize = 40;
        private const int MaxQueueSize = 10000;
        private const int FlushSeconds = 60;
        private const string DefaultEndpoint = "https://rustylub-auth.onrender.com/internal/rust-stats/event";
        private const string DefaultSecret = "CHANGE_ME_TO_A_LONG_RANDOM_SECRET";

        private PluginConfig _config;
        private readonly Dictionary<ulong, PlayerBuffer> _buffer = new Dictionary<ulong, PlayerBuffer>();
        private readonly Dictionary<ulong, DateTime> _sessions = new Dictionary<ulong, DateTime>();
        private readonly HashSet<ulong> _lootedContainers = new HashSet<ulong>();
        private readonly Dictionary<ulong, HashSet<ulong>> _vendingCustomers = new Dictionary<ulong, HashSet<ulong>>();
        private readonly Dictionary<ulong, int> _pendingVendingSpent = new Dictionary<ulong, int>();
        private readonly Dictionary<ulong, int> _pendingVendingPurchases = new Dictionary<ulong, int>();
        private readonly Dictionary<ulong, int> _pendingDronePurchases = new Dictionary<ulong, int>();
        private readonly Dictionary<ulong, ulong> _recyclerUsers = new Dictionary<ulong, ulong>();
        private List<Dictionary<string, object>> _queue = new List<Dictionary<string, object>>();
        private Timer _retryTimer;
        private Timer _flushTimer;
        private Timer _activityTimer;
        private bool _sending;
        private bool _flushInProgress;
        private float _nextRetryDelaySeconds;
        private DateTime _nextRetryUtc = DateTime.MinValue;
        private DateTime _lastWipeStartUtc = DateTime.MinValue;

        private class PluginConfig
        {
            [JsonProperty("Stats API endpoint")]
            public string Endpoint = DefaultEndpoint;

            [JsonProperty("Ingestion secret")]
            public string Secret = DefaultSecret;

            [JsonProperty("Queue retry interval seconds")]
            public float RetryInterval = 15f;

            [JsonProperty("Flush interval seconds")]
            public int FlushInterval = FlushSeconds;
        }

        private class PlayerBuffer
        {
            public string DisplayName;
            public readonly Dictionary<string, int> Add = new Dictionary<string, int>();
            public int LongestKill;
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
            }
            catch (Exception ex)
            {
                PrintError("Config could not be read: " + ex.Message + ". A default config was created.");
                _config = new PluginConfig();
            }

            if (_config == null) _config = new PluginConfig();
            if (string.IsNullOrWhiteSpace(_config.Endpoint)) _config.Endpoint = DefaultEndpoint;
            if (_config.RetryInterval < 5f || _config.RetryInterval > 120f) _config.RetryInterval = 15f;
            // Collect and submit accumulated statistics every 1 minute.
            _config.FlushInterval = FlushSeconds;
            SaveConfig();
        }

        protected override void SaveConfig()
        {
            Config.WriteObject(_config, true);
        }

        private void Init()
        {
            LoadQueue();
        }

        private void OnServerInitialized()
        {
            if (!IsConfigured())
            {
                PrintError("Statistics are disabled until a valid ingestion secret is set in the plugin config.");
            }

            foreach (BasePlayer player in BasePlayer.activePlayerList)
            {
                if (IsValidPlayer(player))
                {
                    _sessions[player.userID] = DateTime.UtcNow;
                }
            }

            _nextRetryDelaySeconds = _config.RetryInterval;
            _retryTimer = timer.Every(_config.RetryInterval, ProcessQueue);
            _flushTimer = timer.Every(FlushSeconds, FlushStats);
            _activityTimer = timer.Every(10f, TrackActivityTime);
            PrintWarning("RustyLubPlayerStats 2.0.0 loaded. Statistics flush interval: " + FlushSeconds + " seconds. Pending events: " + _queue.Count + ".");
            PrepareNextWipePeriod();
            ProcessQueue();
        }

        private void Unload()
        {
            // Save the current counters before the plugin is unloaded. The queue is persisted
            // before any network request, so a restart or timeout does not discard collected data.
            FlushStats();
            SaveQueue();
            if (_retryTimer != null) _retryTimer.Destroy();
            if (_flushTimer != null) _flushTimer.Destroy();
            if (_activityTimer != null) _activityTimer.Destroy();
            _retryTimer = null;
            _flushTimer = null;
            _activityTimer = null;
            _sending = false;
        }

        private bool IsValidPlayer(BasePlayer player)
        {
            return player != null && player.userID >= 76561197960265728UL && player.userID <= 76561202255233023UL;
        }

        private bool IsConfigured()
        {
            return _config != null &&
                !string.IsNullOrWhiteSpace(_config.Endpoint) &&
                _config.Endpoint.StartsWith("https://", StringComparison.OrdinalIgnoreCase) &&
                !_config.Endpoint.Contains("YOUR-BACKEND-URL") &&
                !string.IsNullOrWhiteSpace(_config.Secret) &&
                _config.Secret != DefaultSecret &&
                _config.Secret.Length >= 32;
        }

        private void LoadQueue()
        {
            try
            {
                List<Dictionary<string, object>> saved =
                    Interface.Oxide.DataFileSystem.ReadObject<List<Dictionary<string, object>>>(Name);
                _queue = saved ?? new List<Dictionary<string, object>>();
            }
            catch (Exception ex)
            {
                _queue = new List<Dictionary<string, object>>();
                PrintError("Could not restore the pending statistics queue: " + ex.Message);
            }
        }

        private bool SaveQueue()
        {
            try
            {
                Interface.Oxide.DataFileSystem.WriteObject(Name, _queue);
                return true;
            }
            catch (Exception ex)
            {
                PrintError("Could not save the pending statistics queue: " + ex.Message);
                return false;
            }
        }

        private PlayerBuffer GetBuffer(BasePlayer player)
        {
            if (!IsValidPlayer(player)) return null;

            PlayerBuffer result;
            if (!_buffer.TryGetValue(player.userID, out result))
            {
                result = new PlayerBuffer();
                _buffer[player.userID] = result;
            }

            result.DisplayName = player.displayName;
            return result;
        }

        private void Add(BasePlayer player, string key, int amount)
        {
            if (amount <= 0) return;

            PlayerBuffer data = GetBuffer(player);
            if (data == null) return;

            int current;
            data.Add.TryGetValue(key, out current);
            long total = (long)current + amount;
            data.Add[key] = (int)Math.Min(100000000L, total);
        }

        private void Add(BasePlayer player, string key)
        {
            Add(player, key, 1);
        }

        private void AddById(ulong playerId, string displayName, string key, int amount)
        {
            if (playerId < 76561197960265728UL || playerId > 76561202255233023UL || amount <= 0) return;
            PlayerBuffer data;
            if (!_buffer.TryGetValue(playerId, out data))
            {
                data = new PlayerBuffer();
                _buffer[playerId] = data;
            }
            if (!string.IsNullOrEmpty(displayName)) data.DisplayName = displayName;
            int current;
            data.Add.TryGetValue(key, out current);
            data.Add[key] = (int)Math.Min(100000000L, (long)current + amount);
        }

        private bool IsOilRigArea(Vector3 position)
        {
            try
            {
                if (TerrainMeta.Path == null || TerrainMeta.Path.Monuments == null) return false;
                foreach (MonumentInfo monument in TerrainMeta.Path.Monuments)
                {
                    if (monument == null) continue;
                    string name = monument.name ?? "";
                    if (name.IndexOf("oilrig", StringComparison.OrdinalIgnoreCase) < 0) continue;
                    if (monument.IsInBounds(position)) return true;
                }
            }
            catch { }
            return false;
        }

        private void AddPlaytime(BasePlayer player, DateTime now)
        {
            if (!IsValidPlayer(player)) return;

            DateTime started;
            if (!_sessions.TryGetValue(player.userID, out started))
            {
                _sessions[player.userID] = now;
                return;
            }

            int seconds = (int)Math.Max(0, Math.Min(604800, (now - started).TotalSeconds));
            if (seconds > 0) Add(player, "playtimeSeconds", seconds);
            _sessions[player.userID] = now;
        }

        private void TrackActivityTime()
        {
            const int sampleSeconds = 10;
            foreach (BasePlayer player in BasePlayer.activePlayerList)
            {
                if (!IsValidPlayer(player) || player.IsSleeping()) continue;
                if (player.modelState != null && player.modelState.waterLevel > 0.5f)
                    Add(player, "swimmingSeconds", sampleSeconds);

                BaseMountable mounted = player.GetMounted();
                if (mounted != null)
                {
                    BaseEntity mountEntity = mounted.GetParentEntity();
                    string prefab = mountEntity == null ? (mounted.ShortPrefabName ?? "") : (mountEntity.ShortPrefabName ?? "");
                    if (prefab.IndexOf("submarine", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        prefab.IndexOf("boat", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        prefab.IndexOf("rhib", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        prefab.IndexOf("rowboat", StringComparison.OrdinalIgnoreCase) >= 0)
                        Add(player, "boatingSeconds", sampleSeconds);
                    else if (prefab.IndexOf("minicopter", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        prefab.IndexOf("scraptransporthelicopter", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        prefab.IndexOf("hotairballoon", StringComparison.OrdinalIgnoreCase) >= 0)
                        Add(player, "flyingSeconds", sampleSeconds);
                    else if (prefab.IndexOf("modularcar", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        prefab.IndexOf("car", StringComparison.OrdinalIgnoreCase) >= 0)
                        Add(player, "drivingSeconds", sampleSeconds);
                }

                try
                {
                    if (TerrainMeta.Path != null && TerrainMeta.Path.Monuments != null)
                    {
                        foreach (MonumentInfo monument in TerrainMeta.Path.Monuments)
                        {
                            if (monument != null && monument.IsInBounds(player.transform.position))
                            {
                                Add(player, "monumentSeconds", sampleSeconds);
                                break;
                            }
                        }
                    }
                }
                catch { }
            }
        }

        private void OnPlayerConnected(BasePlayer player)
        {
            if (!IsValidPlayer(player)) return;
            _sessions[player.userID] = DateTime.UtcNow;
            GetBuffer(player);
        }

        private void OnPlayerDisconnected(BasePlayer player, string reason)
        {
            if (!IsValidPlayer(player)) return;
            AddPlaytime(player, DateTime.UtcNow);
            _sessions.Remove(player.userID);
        }

        // Every minute, take a snapshot and enqueue it. Buffer counters are cleared
        // only after the persistent queue has been saved successfully.
        private void FlushStats()
        {
            if (_flushInProgress) return;
            if (!IsConfigured())
            {
                PrintWarning("Statistics flush skipped: configure a valid HTTPS endpoint and ingestion secret first. Collected counters remain in memory.");
                return;
            }

            _flushInProgress = true;
            try
            {
                DateTime now = DateTime.UtcNow;
                foreach (BasePlayer player in BasePlayer.activePlayerList)
                {
                    if (IsValidPlayer(player)) AddPlaytime(player, now);
                }

                if (_buffer.Count == 0) return;

                List<ulong> playerIds = new List<ulong>(_buffer.Keys);
                List<Dictionary<string, object>> newEvents = new List<Dictionary<string, object>>();
                List<object> batch = new List<object>();

                foreach (ulong playerId in playerIds)
                {
                    PlayerBuffer data;
                    if (!_buffer.TryGetValue(playerId, out data) || (data.Add.Count == 0 && data.LongestKill <= 0))
                        continue;

                    Dictionary<string, int> additions = new Dictionary<string, int>(data.Add);
                    Dictionary<string, int> maxima = new Dictionary<string, int>();
                    if (data.LongestKill > 0) maxima["longestKill"] = data.LongestKill;

                    Dictionary<string, object> row = new Dictionary<string, object>();
                    row["playerId"] = playerId.ToString();
                    row["displayName"] = data.DisplayName ?? "";
                    row["add"] = additions;
                    row["max"] = maxima;
                    batch.Add(row);

                    if (batch.Count == BatchSize)
                    {
                        newEvents.Add(CreateBatchEvent(batch));
                        batch = new List<object>();
                    }
                }

                if (batch.Count > 0) newEvents.Add(CreateBatchEvent(batch));
                if (newEvents.Count == 0) return;

                if (_queue.Count + newEvents.Count > MaxQueueSize)
                {
                    PrintError("Statistics queue is full. Current counters were kept; no new data was discarded.");
                    return;
                }

                List<Dictionary<string, object>> oldQueue = _queue;
                List<Dictionary<string, object>> combined = new List<Dictionary<string, object>>(oldQueue);
                combined.AddRange(newEvents);
                _queue = combined;

                if (!SaveQueue())
                {
                    _queue = oldQueue;
                    return;
                }

                foreach (ulong playerId in playerIds) _buffer.Remove(playerId);
                PrintWarning("Statistics snapshot queued: " + newEvents.Count + " batch(es). Pending events: " + _queue.Count + ".");
                ProcessQueue();
            }
            catch (Exception ex)
            {
                PrintError("Statistics flush failed; in-memory counters were retained: " + ex.Message);
            }
            finally
            {
                _flushInProgress = false;
            }
        }

        private Dictionary<string, object> CreateBatchEvent(List<object> players)
        {
            Dictionary<string, object> item = new Dictionary<string, object>();
            item["eventId"] = Guid.NewGuid().ToString("N");
            item["type"] = "stats_batch";
            item["players"] = new List<object>(players);
            return item;
        }

        private void EnqueueEvent(string type, Dictionary<string, object> values, string eventId = null)
        {
            if (!IsConfigured())
            {
                PrintWarning("Cannot queue " + type + ": the statistics endpoint or ingestion secret is not configured.");
                return;
            }

            if (_queue.Count >= MaxQueueSize)
            {
                PrintError("Statistics queue is full. Event " + type + " was not queued.");
                return;
            }

            Dictionary<string, object> item = new Dictionary<string, object>();
            item["eventId"] = string.IsNullOrWhiteSpace(eventId) ? Guid.NewGuid().ToString("N") : eventId;
            item["type"] = type;
            foreach (KeyValuePair<string, object> pair in values) item[pair.Key] = pair.Value;

            _queue.Add(item);
            if (!SaveQueue())
            {
                _queue.RemoveAt(_queue.Count - 1);
                return;
            }
            ProcessQueue();
        }

        private void ProcessQueue()
        {
            if (_sending || _queue.Count == 0 || DateTime.UtcNow < _nextRetryUtc) return;

            if (!IsConfigured())
            {
                PrintError("Statistics delivery blocked: endpoint/secret configuration is invalid. Pending events: " + _queue.Count + ".");
                return;
            }

            Dictionary<string, object> current = _queue[0];
            string eventId = current.ContainsKey("eventId") ? Convert.ToString(current["eventId"]) : "unknown";
            string eventType = current.ContainsKey("type") ? Convert.ToString(current["type"]) : "unknown";
            string payload;
            try
            {
                payload = JsonConvert.SerializeObject(current);
            }
            catch (Exception ex)
            {
                PrintError("Could not serialize queued statistics event " + eventId + ": " + ex.Message);
                return;
            }

            _sending = true;
            Dictionary<string, string> headers = new Dictionary<string, string>();
            headers["Authorization"] = "Bearer " + _config.Secret;
            headers["Content-Type"] = "application/json";
            headers["Accept"] = "application/json";

            PrintWarning("Sending statistics event " + eventId + " (" + eventType + "). Pending events: " + _queue.Count + ".");

            try
            {
                webrequest.Enqueue(_config.Endpoint, payload, (code, response) =>
                {
                    _sending = false;

                    // Backend responds 202 only after the Firestore transaction is committed.
                    if (code >= 200 && code < 300)
                    {
                        if (_queue.Count > 0 && object.ReferenceEquals(_queue[0], current))
                        {
                            _queue.RemoveAt(0);
                            if (!SaveQueue())
                            {
                                _queue.Insert(0, current);
                                PrintError("Statistics event " + eventId + " was accepted (HTTP " + code + "), but queue persistence failed. It will be retried safely.");
                                return;
                            }
                        }

                        _nextRetryDelaySeconds = _config.RetryInterval;
                        _nextRetryUtc = DateTime.MinValue;
                        PrintWarning("Statistics event " + eventId + " accepted by backend: HTTP " + code + ". Pending events: " + _queue.Count + ".");
                        ProcessQueue();
                        return;
                    }

                    string detail = string.IsNullOrEmpty(response) ? "no response body" : response;
                    if (detail.Length > 400) detail = detail.Substring(0, 400);
                    float retryIn = ScheduleRetry();
                    PrintError("Statistics delivery failed for event " + eventId + ": HTTP/status " + code + ". Event retained for retry. Next retry in " + retryIn + " seconds. " + detail);
                }, this, RequestMethod.POST, headers, 20f);
            }
            catch (Exception ex)
            {
                _sending = false;
                float retryIn = ScheduleRetry();
                PrintError("Could not start statistics HTTP request for event " + eventId + ": " + ex.Message + ". Event retained for retry. Next retry in " + retryIn + " seconds.");
            }
        }

        private float ScheduleRetry()
        {
            if (_nextRetryDelaySeconds < _config.RetryInterval)
                _nextRetryDelaySeconds = _config.RetryInterval;

            float retryIn = _nextRetryDelaySeconds;
            _nextRetryUtc = DateTime.UtcNow.AddSeconds(retryIn);
            _nextRetryDelaySeconds = Math.Min(retryIn * 2f, 900f);
            return retryIn;
        }

        private void OnEntityDeath(BaseCombatEntity entity, HitInfo info)
        {
            if (entity == null) return;

            BasePlayer victim = entity as BasePlayer;
            BasePlayer attacker = info == null ? null : info.InitiatorPlayer;

            if (IsValidPlayer(victim))
            {
                Add(victim, "deaths");
                if (info != null && info.damageTypes != null &&
                    info.damageTypes.GetMajorityDamageType() == Rust.DamageType.Suicide)
                {
                    Add(victim, "suicides");
                    return;
                }

                if (IsOilRigArea(victim.transform.position)) Add(victim, "oilrigDeaths");
                if (!IsValidPlayer(attacker) || attacker.userID == victim.userID) return;
                Add(attacker, "kills");
                Add(attacker, "pvpKills");
                if (IsOilRigArea(attacker.transform.position)) Add(attacker, "oilrigKills");
                if (attacker.modelState != null && attacker.modelState.waterLevel > 0.5f) Add(attacker, "divingKills");
                if (info != null && info.isHeadshot) Add(attacker, "headshots");
                if (info != null && info.IsProjectile())
                {
                    PlayerBuffer data = GetBuffer(attacker);
                    if (data != null) data.LongestKill = Math.Max(data.LongestKill, Mathf.Clamp(Mathf.RoundToInt(info.ProjectileDistance), 0, 100000));
                }
                return;
            }

            if (!IsValidPlayer(attacker)) return;

            if (victim != null)
            {
                Add(attacker, "npcKills");
                return;
            }

            string prefab = entity.ShortPrefabName ?? "";
            if (prefab.IndexOf("submarine", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                Add(attacker, "subKills");
                Add(attacker, "subsDestroyed");
                return;
            }
            if (prefab.IndexOf("boat", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                Add(attacker, "boatsDestroyed");
                return;
            }
            if (prefab == "bear" || prefab == "polarbear" || prefab == "boar" ||
                prefab == "stag" || prefab == "wolf" || prefab == "wolf2" ||
                prefab == "chicken" || prefab == "horse")
                Add(attacker, "animalKills");
            else if (prefab == "patrolhelicopter")
                Add(attacker, "heliKills");
            else if (prefab == "bradleyapc")
                Add(attacker, "bradleyKills");
            else if (prefab.Contains("barrel") && entity is LootContainer)
            {
                Add(attacker, "barrelsBroken");
                LootContainer barrel = entity as LootContainer;
                AddScrapFromContainer(attacker, barrel == null ? null : barrel.inventory, "barrelScrap");
            }
        }

        private void OnPlayerWound(BasePlayer player, HitInfo info)
        {
            if (!IsValidPlayer(player) || info == null) return;
            BasePlayer attacker = info.InitiatorPlayer;
            if (IsValidPlayer(attacker) && attacker.userID == player.userID)
            {
                Add(player, "selfWounds");
                return;
            }
            if (!IsValidPlayer(attacker)) return;
            Add(attacker, "wounds");
        }

        private void OnWeaponFired(BaseProjectile projectile, BasePlayer player, ItemModProjectile mod, ProtoBuf.ProjectileShoot shoot)
        {
            if (!IsValidPlayer(player) || shoot == null || shoot.projectiles == null) return;
            Add(player, "bulletsFired", shoot.projectiles.Count);
        }

        private void OnPlayerAttack(BasePlayer attacker, HitInfo info)
        {
            if (!IsValidPlayer(attacker) || info == null || !info.IsProjectile()) return;
            BasePlayer target = info.HitEntity as BasePlayer;
            if (IsValidPlayer(target) && target.userID != attacker.userID) Add(attacker, "bulletsHit");
        }

        private void OnDispenserGather(ResourceDispenser dispenser, BasePlayer player, Item item)
        {
            RecordResource(player, item);
        }

        private void OnDispenserBonus(ResourceDispenser dispenser, BasePlayer player, Item item)
        {
            RecordResource(player, item);
        }

        private void OnCollectiblePickup(CollectibleEntity collectible, BasePlayer player)
        {
            RecordCollectible(collectible, player);
        }

        private object OnCollectiblePickup(CollectibleEntity collectible, BasePlayer player, bool eat)
        {
            if (!eat) RecordCollectible(collectible, player);
            return null;
        }

        private void RecordCollectible(CollectibleEntity collectible, BasePlayer player)
        {
            if (collectible == null || collectible.itemList == null || !IsValidPlayer(player)) return;
            foreach (ItemAmount amount in collectible.itemList)
            {
                if (amount != null && amount.itemDef != null)
                    RecordResource(player, amount.itemDef.shortname, Mathf.CeilToInt(amount.amount));
            }
        }

        private void RecordResource(BasePlayer player, Item item)
        {
            if (item == null || item.info == null) return;
            RecordResource(player, item.info.shortname, item.amount);
        }

        private void RecordResource(BasePlayer player, string shortname, int amount)
        {
            if (!IsValidPlayer(player) || amount <= 0) return;
            Add(player, "resourcesGathered", amount);
            if (shortname == "wood") Add(player, "wood", amount);
            else if (shortname == "stones") Add(player, "stones", amount);
            else if (shortname == "metal.ore") Add(player, "metalOre", amount);
            else if (shortname == "sulfur.ore") Add(player, "sulfurOre", amount);
            else if (shortname == "hq.metal.ore") Add(player, "hqmOre", amount);
            else if (shortname == "cloth") Add(player, "cloth", amount);
            else if (shortname == "leather") Add(player, "leather", amount);
            else if (shortname == "fat.animal") Add(player, "animalFat", amount);
            else if (shortname == "bone.fragments") Add(player, "boneFragments", amount);
            else if (shortname == "yellow.berry") Add(player, "yellowBerry", amount);
            else if (shortname == "red.berry") Add(player, "redBerry", amount);
            else if (shortname == "blue.berry") Add(player, "blueBerry", amount);
            else if (shortname == "green.berry") Add(player, "greenBerry", amount);
            else if (shortname == "white.berry") Add(player, "whiteBerry", amount);
            else if (shortname == "mushroom") Add(player, "mushroom", amount);
            else if (shortname == "pumpkin") Add(player, "pumpkin", amount);
            else if (shortname == "corn") Add(player, "corn", amount);
            else if (shortname == "potato") Add(player, "potato", amount);
            else if (shortname == "wheat") Add(player, "wheat", amount);
            else if (shortname.StartsWith("flower.")) Add(player, "flowers", amount);
            else if (shortname == "egg") Add(player, "eggs", amount);
        }

        private void OnEntityBuilt(Planner plan, GameObject go)
        {
            if (plan == null || go == null) return;
            BasePlayer owner = plan.GetOwnerPlayer();
            if (!IsValidPlayer(owner)) return;
            BaseEntity entity = go.ToBaseEntity();
            if (entity == null) return;
            if (entity is BuildingBlock) Add(owner, "blocksPlaced");
            else
            {
                Add(owner, "deployablesPlaced");
                string shortName = entity.ShortPrefabName ?? "";
                if (shortName.IndexOf("door", StringComparison.OrdinalIgnoreCase) >= 0) Add(owner, "doorsPlaced");
            }
        }

        private void OnStructureUpgrade(BaseCombatEntity entity, BasePlayer player, BuildingGrade.Enum grade)
        {
            if (IsValidPlayer(player)) Add(player, "upgrades");
        }

        private void OnRocketLaunched(BasePlayer player, BaseEntity entity)
        {
            if (!IsValidPlayer(player)) return;
            string prefab = entity == null ? "" : (entity.ShortPrefabName ?? "");
            if (prefab.IndexOf("hv", StringComparison.OrdinalIgnoreCase) >= 0) Add(player, "hvRocketsLaunched");
            else Add(player, "rocketsLaunched");
        }

        private void OnExplosiveThrown(BasePlayer player, BaseEntity entity)
        {
            if (!IsValidPlayer(player) || entity == null) return;
            string prefab = entity.ShortPrefabName ?? "";
            if (prefab == "explosive.timed.deployed") Add(player, "c4Thrown");
            else if (prefab == "explosive.satchel.deployed") Add(player, "satchelsThrown");
            else if (prefab == "grenade.beancan.deployed") Add(player, "explosivesThrown");
            else return;
            if (prefab != "grenade.beancan.deployed") Add(player, "explosivesThrown");
        }

        private void AddScrapFromContainer(BasePlayer player, ItemContainer inventory, string key)
        {
            if (!IsValidPlayer(player) || inventory == null || inventory.itemList == null) return;
            int scrap = 0;
            foreach (Item item in inventory.itemList)
            {
                if (item != null && item.info != null && item.info.shortname == "scrap")
                    scrap = (int)Math.Min(100000000L, (long)scrap + item.amount);
            }
            if (scrap > 0) Add(player, key, scrap);
        }

        private void OnLootEntity(BasePlayer player, BaseEntity targetEntity)
        {
            if (!IsValidPlayer(player) || targetEntity == null) return;

            Recycler recycler = targetEntity as Recycler;
            if (recycler != null && recycler.net != null)
                _recyclerUsers[recycler.net.ID.Value] = player.userID;

            LootContainer container = targetEntity as LootContainer;
            if (container == null || container.net == null) return;
            string prefab = container.ShortPrefabName ?? "";
            bool airdrop = prefab == "supply_drop";
            if (!airdrop && prefab.IndexOf("crate", StringComparison.OrdinalIgnoreCase) < 0) return;
            ulong id = container.net.ID.Value;
            if (!_lootedContainers.Add(id)) return;
            Add(player, airdrop ? "airdropsLooted" : "cratesLooted");
            if (!airdrop) AddScrapFromContainer(player, container.inventory, "crateScrap");
        }

        private object OnItemRecycleAmount(Item slot, int amount, Recycler recycler)
        {
            if (slot == null || slot.info == null || slot.info.Blueprint == null || recycler == null || amount <= 0) return null;
            int scrapPerItem = Convert.ToInt32(slot.info.Blueprint.scrapFromRecycle);
            if (scrapPerItem <= 0) return null;
            ulong recyclerId = recycler.net == null ? 0UL : recycler.net.ID.Value;
            ulong playerId;
            if (_recyclerUsers.TryGetValue(recyclerId, out playerId))
                AddById(playerId, "", "recyclerScrap", scrapPerItem * amount);
            else if (recycler.OwnerID >= 76561197960265728UL && recycler.OwnerID <= 76561202255233023UL)
                AddById(recycler.OwnerID, "", "recyclerScrap", scrapPerItem * amount);
            return null;
        }

        private void OnCrateHackEnd(HackableLockedCrate crate)
        {
            if (crate == null || crate.IsDestroyed) return;
            ulong hackerId = crate.OwnerID;
            AddById(hackerId, "", "cratesFreed", 1);
        }

        private void OnGrowableGathered(GrowableEntity growable, Item item, BasePlayer player)
        {
            if (!IsValidPlayer(player)) return;
            Add(player, "plantsHarvested");
            if (item != null && item.info != null) RecordResource(player, item.info.shortname, item.amount);
        }

        private void OnFishCatch(Item fish, BaseFishingRod rod, BasePlayer player)
        {
            if (IsValidPlayer(player)) Add(player, "fishCaught");
        }

        private void OnItemCraftFinished(ItemCraftTask task, Item item, ItemCrafter crafter)
        {
            if (crafter != null) Add(crafter.owner, "itemsCrafted");
        }

        private object OnVendingTransaction(VendingMachine machine, BasePlayer buyer, int sellOrderId, int numberOfTransactions, ItemContainer targetContainer)
        {
            if (!IsValidPlayer(buyer) || numberOfTransactions <= 0 || machine == null ||
                machine.sellOrders == null || machine.sellOrders.sellOrders == null ||
                sellOrderId < 0 || sellOrderId >= machine.sellOrders.sellOrders.Count) return null;
            var order = machine.sellOrders.sellOrders[sellOrderId];
            int currencyPerTransaction = VendingMachine.GetTotalPriceForOrder(order);
            _pendingVendingSpent[buyer.userID] = Math.Max(0, currencyPerTransaction * numberOfTransactions);
            _pendingVendingPurchases[buyer.userID] = numberOfTransactions;
            if ((machine.ShortPrefabName ?? "").IndexOf("drone", StringComparison.OrdinalIgnoreCase) >= 0)
                _pendingDronePurchases[buyer.userID] = numberOfTransactions;
            return null;
        }

        private void OnGiveSoldItem(VendingMachine machine, Item soldItem, BasePlayer buyer)
        {
            if (machine == null || soldItem == null || !IsValidPlayer(buyer)) return;
            Add(buyer, "itemsBought", soldItem.amount);
            Add(buyer, "itemsReceived", soldItem.amount);
            int purchases;
            if (_pendingVendingPurchases.TryGetValue(buyer.userID, out purchases))
            {
                Add(buyer, "purchases", purchases);
                Add(buyer, "vendingPurchases", purchases);
                _pendingVendingPurchases.Remove(buyer.userID);
            }
            int spent;
            if (_pendingVendingSpent.TryGetValue(buyer.userID, out spent))
            {
                if (spent > 0) Add(buyer, "itemsSpent", spent);
                _pendingVendingSpent.Remove(buyer.userID);
            }
            int dronePurchases;
            if (_pendingDronePurchases.TryGetValue(buyer.userID, out dronePurchases))
            {
                Add(buyer, "dronePurchases", dronePurchases);
                _pendingDronePurchases.Remove(buyer.userID);
            }
            ulong ownerId = machine.OwnerID;
            if (ownerId < 76561197960265728UL || ownerId > 76561202255233023UL) return;
            AddById(ownerId, "", "sales", 1);
            AddById(ownerId, "", "itemsSold", soldItem.amount);
            AddById(ownerId, "", "customers", 1);
            HashSet<ulong> customers;
            if (!_vendingCustomers.TryGetValue(ownerId, out customers))
            {
                customers = new HashSet<ulong>();
                _vendingCustomers[ownerId] = customers;
            }
            if (customers.Add(buyer.userID)) AddById(ownerId, "", "uniqueCustomers", 1);
        }

        private void OnMissionStarted(BaseMission mission, BaseMission.MissionInstance instance, BasePlayer assignee)
        {
            if (IsValidPlayer(assignee)) Add(assignee, "missionsStarted");
        }

        private void OnMissionSucceeded(BaseMission mission, BaseMission.MissionInstance instance, BasePlayer assignee)
        {
            if (IsValidPlayer(assignee)) Add(assignee, "missionsCompleted");
        }

        private object OnItemAction(Item item, string action, BasePlayer player)
        {
            if (!IsValidPlayer(player) || item == null || string.IsNullOrEmpty(action)) return null;
            if (action.Equals("gut", StringComparison.OrdinalIgnoreCase) &&
                item.info != null && item.info.shortname.IndexOf("fish", StringComparison.OrdinalIgnoreCase) >= 0)
                Add(player, "fishGutted", item.amount);
            return null;
        }

        private object OnBigWheelWin(BigWheelGame game, Item scrap, BigWheelBettingTerminal terminal, int multiplier)
        {
            if (terminal == null || !IsValidPlayer(terminal.lastPlayer) || scrap == null) return null;
            BasePlayer player = terminal.lastPlayer;
            Add(player, "scrapWageredWheel", scrap.amount);
            if (multiplier > 0) Add(player, "scrapWonWheel", scrap.amount * multiplier);
            return null;
        }

        private void OnBigWheelLoss(BigWheelGame game, Item scrap, BigWheelBettingTerminal terminal)
        {
            if (terminal == null || !IsValidPlayer(terminal.lastPlayer) || scrap == null) return;
            Add(terminal.lastPlayer, "scrapWageredWheel", scrap.amount);
        }

        private void OnPlayerDropActiveItem(BasePlayer player, Item item)
        {
            if (IsValidPlayer(player) && item != null) Add(player, "itemsDropped", item.amount);
        }

        private object OnWireConnect(BasePlayer player, IOEntity entity1, int inputs, IOEntity entity2, int outputs, List<Vector3> linePoints, List<float> slackLevels)
        {
            if (!IsValidPlayer(player) || entity1 == null || entity2 == null) return null;
            float distance = 0f;
            if (linePoints != null && linePoints.Count > 1)
            {
                for (int i = 1; i < linePoints.Count; i++)
                    distance += Vector3.Distance(linePoints[i - 1], linePoints[i]);
            }
            else
            {
                distance = Vector3.Distance(entity1.transform.position, entity2.transform.position);
            }
            Add(player, "wiringMeters", Mathf.Max(1, Mathf.CeilToInt(distance)));
            return null;
        }

        private void OnEntityTakeDamage(BaseCombatEntity entity, HitInfo info)
        {
            if (entity == null || info == null || !(entity is BuildingBlock)) return;
            BasePlayer attacker = info.InitiatorPlayer;
            if (!IsValidPlayer(attacker)) return;
            string weapon = info.WeaponPrefab == null ? "" : (info.WeaponPrefab.ShortPrefabName ?? "");
            if (weapon.IndexOf("rocket", StringComparison.OrdinalIgnoreCase) < 0) return;
            bool online = false;
            BuildingPrivlidge privilege = entity.GetBuildingPrivilege();
            if (privilege != null && privilege.authorizedPlayers != null)
            {
                foreach (ulong authorizedId in privilege.authorizedPlayers)
                {
                    BasePlayer authorizedPlayer = BasePlayer.FindByID(authorizedId);
                    if (authorizedPlayer != null && authorizedPlayer.IsConnected)
                    {
                        online = true;
                        break;
                    }
                }
            }
            else if (entity.OwnerID != 0UL)
            {
                BasePlayer owner = BasePlayer.FindByID(entity.OwnerID);
                online = owner != null && owner.IsConnected;
            }
            Add(attacker, online ? "rocketsHitBaseOnline" : "rocketsHitBaseOffline");
        }

        [ConsoleCommand("rustylubstats.startwipe")]
        private void StartWipeCommand(ConsoleSystem.Arg arg)
        {
            if (arg == null) return;
            if (arg.Connection != null && arg.Connection.authLevel < 2)
            {
                arg.ReplyWith("Permission denied.");
                return;
            }

            string kind = arg.GetString(0, "map").ToLowerInvariant() == "global" ? "global" : "map";
            StartWipePeriod(kind);
            arg.ReplyWith("Rusty.Lub statistics: " + kind + " wipe event queued.");
        }

        private void OnNewSave(string filename)
        {
            DateTime now = DateTime.UtcNow;
            if ((now - _lastWipeStartUtc).TotalMinutes < 10) return;

            DateTime moscow = now.AddHours(3);
            bool globalWipe = (moscow.DayOfWeek == DayOfWeek.Thursday && moscow.Day <= 7) ||
                (moscow.DayOfWeek == DayOfWeek.Friday && moscow.Day >= 2 && moscow.Day <= 8 && moscow.Hour < 6);
            StartWipePeriod(globalWipe ? "global" : "map");
        }

        private void StartWipePeriod(string kind)
        {
            DateTime now = DateTime.UtcNow;
            if ((now - _lastWipeStartUtc).TotalMinutes < 10) return;

            // Flush previous wipe counters before announcing the next wipe.
            FlushStats();
            _lastWipeStartUtc = now;
            _lootedContainers.Clear();

            DateTime moscow = now.AddHours(3);
            Dictionary<string, object> values = new Dictionary<string, object>();
            values["wipeId"] = "wipe-" + moscow.ToString("yyyyMMdd");
            values["wipeKind"] = kind == "global" ? "global" : "map";
            values["label"] = moscow.ToString("yyyy-MM-dd HH:mm") + " MSK";
            EnqueueEvent("wipe_start", values);
            PrepareNextWipePeriod();
        }

        private void PrepareNextWipePeriod()
        {
            DateTime nowMoscow = DateTime.UtcNow.AddHours(3);
            DateTime monthStart = new DateTime(nowMoscow.Year, nowMoscow.Month, 1);
            DateTime selectedStart = DateTime.MaxValue;
            string selectedKind = null;

            for (int offset = 0; offset < 3; offset++)
            {
                DateTime firstDay = monthStart.AddMonths(offset);
                int daysToThursday = ((int)DayOfWeek.Thursday - (int)firstDay.DayOfWeek + 7) % 7;
                DateTime globalDate = firstDay.AddDays(daysToThursday);
                DateTime mapDate = globalDate.AddDays(14);

                DateTime globalStart = globalDate.Date.AddHours(GetWipeHour(globalDate));
                if (globalStart > nowMoscow && globalStart < selectedStart)
                {
                    selectedStart = globalStart;
                    selectedKind = "global";
                }

                DateTime mapStart = mapDate.Date.AddHours(GetWipeHour(mapDate));
                if (mapStart > nowMoscow && mapStart < selectedStart)
                {
                    selectedStart = mapStart;
                    selectedKind = "map";
                }
            }

            if (selectedKind == null) return;

            string wipeId = "wipe-" + selectedStart.ToString("yyyyMMdd");
            DateTime startsAtUtc = selectedStart.AddHours(-3);
            Dictionary<string, object> values = new Dictionary<string, object>();
            values["wipeId"] = wipeId;
            values["wipeKind"] = selectedKind;
            values["startsAt"] = startsAtUtc.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
            values["label"] = selectedStart.ToString("yyyy-MM-dd HH:mm") + " MSK";
            EnqueueEvent("wipe_prepare", values, "prepare-" + wipeId);
        }

        private int GetWipeHour(DateTime date)
        {
            if (date.Year == 2026 && date.Month == 12 && date.Day == 17) return 19;
            return date.Month >= 4 && date.Month <= 10 ? 21 : 22;
        }
    }
}
