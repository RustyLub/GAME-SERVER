using System;
using System.Collections.Generic;
using Oxide.Core;

namespace Oxide.Plugins
{
    [Info("RustyLubWipeScheduler", "Rusty.Lub", "1.0.0")]
    [Description("Triggers Rusty.Lub statistics wipe rotation at the scheduled MSK wipe time.")]
    public class RustyLubWipeScheduler : RustPlugin
    {
        private const int MoscowUtcOffsetHours = 3;
        private const float CheckIntervalSeconds = 10f;
        private const double CatchUpHours = 6d;

        private Timer _checkTimer;
        private HashSet<string> _processedWipes = new HashSet<string>();

        private class SchedulerData
        {
            public List<string> ProcessedWipes = new List<string>();
        }

        private void Init()
        {
            LoadData();
        }

        private void OnServerInitialized()
        {
            CheckSchedule();
            _checkTimer = timer.Every(CheckIntervalSeconds, CheckSchedule);
            Puts("RustyLubWipeScheduler started. Time zone: MSK (UTC+3).");
        }

        private void Unload()
        {
            if (_checkTimer != null)
            {
                _checkTimer.Destroy();
                _checkTimer = null;
            }

            SaveData();
        }

        private void LoadData()
        {
            try
            {
                SchedulerData data = Interface.Oxide.DataFileSystem.ReadObject<SchedulerData>(Name);
                _processedWipes = data != null && data.ProcessedWipes != null
                    ? new HashSet<string>(data.ProcessedWipes)
                    : new HashSet<string>();
            }
            catch (Exception ex)
            {
                _processedWipes = new HashSet<string>();
                PrintError("Could not load scheduler state: " + ex.Message);
            }
        }

        private void SaveData()
        {
            try
            {
                Interface.Oxide.DataFileSystem.WriteObject(Name, new SchedulerData
                {
                    ProcessedWipes = new List<string>(_processedWipes)
                });
            }
            catch (Exception ex)
            {
                PrintError("Could not save scheduler state: " + ex.Message);
            }
        }

        private void CheckSchedule()
        {
            DateTime nowUtc = DateTime.UtcNow;
            DateTime nowMsk = nowUtc.AddHours(MoscowUtcOffsetHours);
            DateTime scheduledAt;
            string wipeKind;

            if (!TryGetDueWipe(nowMsk, out scheduledAt, out wipeKind))
                return;

            string wipeId = "wipe-" + scheduledAt.ToString("yyyyMMdd");
            if (_processedWipes.Contains(wipeId))
                return;

            if (plugins.Find("RustyLubPlayerStats") == null)
            {
                PrintWarning("Wipe " + wipeId + " is due, but RustyLubPlayerStats is not loaded. Will retry.");
                return;
            }

            // Persist first so a plugin/server reload cannot issue the same scheduled command twice.
            _processedWipes.Add(wipeId);
            SaveData();

            server.Command("rustylubstats.startwipe", wipeKind);
            Puts("Triggered " + wipeKind + " statistics period for " + wipeId +
                " at " + scheduledAt.ToString("yyyy-MM-dd HH:mm") + " MSK.");
        }

        private bool TryGetDueWipe(DateTime nowMsk, out DateTime scheduledAt, out string wipeKind)
        {
            scheduledAt = DateTime.MinValue;
            wipeKind = null;

            DateTime monthStart = new DateTime(nowMsk.Year, nowMsk.Month, 1);
            DateTime latestCandidate = DateTime.MinValue;

            for (int offset = -1; offset <= 2; offset++)
            {
                DateTime firstDay = monthStart.AddMonths(offset);
                int daysToThursday = ((int)DayOfWeek.Thursday - (int)firstDay.DayOfWeek + 7) % 7;
                DateTime globalDate = firstDay.AddDays(daysToThursday);
                DateTime mapDate = globalDate.AddDays(14);

                DateTime globalStart = globalDate.Date.AddHours(GetWipeHour(globalDate));
                DateTime mapStart = mapDate.Date.AddHours(GetWipeHour(mapDate));

                if (IsDue(globalStart, nowMsk) && globalStart > latestCandidate)
                {
                    latestCandidate = globalStart;
                    wipeKind = "global";
                }

                if (IsDue(mapStart, nowMsk) && mapStart > latestCandidate)
                {
                    latestCandidate = mapStart;
                    wipeKind = "map";
                }
            }

            if (wipeKind == null)
                return false;

            scheduledAt = latestCandidate;
            return true;
        }

        private bool IsDue(DateTime scheduled, DateTime now)
        {
            return now >= scheduled && now <= scheduled.AddHours(CatchUpHours);
        }

        // Keep this schedule in sync with RustyLubPlayerStats.GetWipeHour().
        private int GetWipeHour(DateTime date)
        {
            if (date.Year == 2026 && date.Month == 12 && date.Day == 17)
                return 19;

            return date.Month >= 4 && date.Month <= 10 ? 21 : 22;
        }
    }
}
