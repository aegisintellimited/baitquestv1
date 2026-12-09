"""Unit tests for campaign_scheduler.compute_release_schedule."""
from __future__ import annotations

import datetime
import unittest

from runtime.campaign_scheduler import compute_release_schedule


class TestComputeReleaseSchedule(unittest.TestCase):
    def test_empty_missions(self):
        result = compute_release_schedule(
            start_date="2025-01-01",
            missions_count=0,
            release_weekday=3,
            release_hour=18,
            release_minute=0,
            timezone="UTC",
        )
        self.assertEqual(result, [])

    def test_single_mission_same_weekday(self):
        # 2025-01-02 is a Thursday (weekday 3)
        result = compute_release_schedule(
            start_date="2025-01-02",
            missions_count=1,
            release_weekday=3,
            release_hour=18,
            release_minute=0,
            timezone="UTC",
        )
        self.assertEqual(len(result), 1)
        dt = result[0]
        self.assertEqual(dt.weekday(), 3)
        self.assertEqual(dt.hour, 18)
        self.assertEqual(dt.minute, 0)
        self.assertIsNotNone(dt.tzinfo)

    def test_multiple_missions_weekly_spacing(self):
        result = compute_release_schedule(
            start_date="2025-01-01",  # Wednesday
            missions_count=3,
            release_weekday=3,        # Thursday
            release_hour=9,
            release_minute=30,
            timezone="UTC",
        )
        self.assertEqual(len(result), 3)
        # First release is 2025-01-02 (Thursday)
        self.assertEqual(result[0].date(), datetime.date(2025, 1, 2))
        # Second is 7 days later
        delta = result[1] - result[0]
        self.assertEqual(delta.days, 7)
        # Third is 14 days after first
        delta2 = result[2] - result[0]
        self.assertEqual(delta2.days, 14)

    def test_start_date_after_weekday_wraps(self):
        # start on Friday (weekday 4), release on Thursday (3) — should be 6 days ahead
        result = compute_release_schedule(
            start_date="2025-01-03",  # Friday
            missions_count=1,
            release_weekday=3,        # Thursday
            release_hour=12,
            release_minute=0,
            timezone="UTC",
        )
        self.assertEqual(result[0].date(), datetime.date(2025, 1, 9))  # next Thursday

    def test_timezone_conversion(self):
        # Release at 18:00 London time (UTC+0 in winter) should == 18:00 UTC
        result_utc = compute_release_schedule(
            start_date="2025-01-02",
            missions_count=1,
            release_weekday=3,
            release_hour=18,
            release_minute=0,
            timezone="UTC",
        )
        result_london = compute_release_schedule(
            start_date="2025-01-02",
            missions_count=1,
            release_weekday=3,
            release_hour=18,
            release_minute=0,
            timezone="Europe/London",
        )
        # In January, London is UTC+0 so they should be equal
        self.assertEqual(
            result_utc[0].replace(tzinfo=None),
            result_london[0].replace(tzinfo=None),
        )

    def test_dst_summer_offset(self):
        # In June, Europe/London is UTC+1 so 18:00 local = 17:00 UTC
        result = compute_release_schedule(
            start_date="2025-06-05",  # Thursday
            missions_count=1,
            release_weekday=3,
            release_hour=18,
            release_minute=0,
            timezone="Europe/London",
        )
        self.assertEqual(result[0].hour, 17)
        self.assertEqual(result[0].minute, 0)

    def test_invalid_timezone_falls_back_to_utc(self):
        result = compute_release_schedule(
            start_date="2025-01-02",
            missions_count=1,
            release_weekday=3,
            release_hour=18,
            release_minute=0,
            timezone="Invalid/Timezone",
        )
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0].hour, 18)


if __name__ == "__main__":
    unittest.main()
