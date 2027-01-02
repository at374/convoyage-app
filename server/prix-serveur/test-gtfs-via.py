import datetime as dt
import importlib.util
import io
import unittest
import zipfile
from pathlib import Path

spec = importlib.util.spec_from_file_location("gtfs_via", Path(__file__).with_name("gtfs-via.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

DAY = dt.date(2027, 1, 3)
O,V,W,D = "87722025","87723395","87723000","87747006"

def fixture(ambiguous=False, direct=False, removed=False):
    data = io.BytesIO()
    with zipfile.ZipFile(data,"w") as z:
        z.writestr("calendar.txt","service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\ns,0,0,0,0,0,0,1,20270101,20270131\n")
        z.writestr("calendar_dates.txt","service_id,date,exception_type\n"+("s,20270103,2\n" if removed else ""))
        z.writestr("routes.txt","route_id,route_type\nr,2\nb,3\n")
        z.writestr("trips.txt","route_id,service_id,trip_id,trip_short_name\nr,s,t1,1\nr,s,t2,2\nb,s,bus,bus\n"+("r,s,t3,3\n" if direct else ""))
        z.writestr("stops.txt","stop_id,stop_name,parent_station\n"+ "".join(f"StopPoint:{u},Station {u},StopArea:{u}\n" for u in (O,V,W,D)))
        header = "trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type\n"
        def row(t,time,u,seq): return f"{t},{time},{time},StopPoint:{u},{seq},0,0\n"
        lines=row("t1","16:57:00",O,1)+row("t1","17:23:00",V,2)
        if ambiguous: lines+=row("t1","17:30:00",W,3)
        lines+=row("t2","17:34:00",V,1)
        if ambiguous: lines+=row("t2","17:40:00",W,2)
        lines+=row("t2","18:39:00",D,3)
        lines+=row("bus","16:57:00",O,1)+row("bus","18:39:00",D,2)
        if direct: lines+=row("t3","16:57:00",O,1)+row("t3","18:39:00",D,2)
        z.writestr("stop_times.txt",header+lines)
    return zipfile.ZipFile(data)

class Tests(unittest.TestCase):
    def run_case(self, **kw):
        with fixture(**kw) as z: return m.inspect_timetable(z,DAY,O,D,"16:57","18:39")
    def test_unique(self):
        r=self.run_case()
        self.assertEqual(r["candidate_stations"],[V])
        self.assertEqual(r["status"],"unique_timetable_station")
        self.assertEqual(r["candidates"][0]["transfer_seconds"],660)
        self.assertFalse(r["price_verified"])
        self.assertFalse(r["direct_trips"])
    def test_ambiguous(self):
        self.assertEqual(self.run_case(ambiguous=True)["status"],"ambiguous")
    def test_direct_conflict(self):
        self.assertEqual(self.run_case(direct=True)["status"],"ambiguous")
    def test_removed_service(self):
        with self.assertRaises(ValueError): self.run_case(removed=True)
    def test_wrong_time(self):
        with fixture() as z:
            r=m.inspect_timetable(z,DAY,O,D,"16:58","18:39")
            self.assertEqual(r["status"],"no_one_transfer_candidate")
    def test_coach_scope(self):
        with fixture() as z:
            r=m.inspect_timetable(z,DAY,O,D,"16:57","18:39",include_coach=True)
            self.assertIn("bus",r["direct_trips"])
            self.assertEqual(r["scope"],"rail_and_coach")
            self.assertEqual(r["status"],"ambiguous")
            self.assertFalse(r["price_verified"])
    def test_wrong_station(self):
        with fixture() as z:
            r=m.inspect_timetable(z,DAY,W,D,"16:57","18:39")
            self.assertEqual(r["candidate_count"],0)

if __name__=="__main__": unittest.main()
