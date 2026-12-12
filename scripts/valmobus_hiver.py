"""Partial Valmobus extract, winter 2026–27. Only timed, located stops.
Coordinates from Cars Région S62 (ZE 102466/102467, 102465, 102457).
Times after midnight belong to the previous operating day.
"""
from io import BytesIO
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

SOURCE = 'https://www.valmorel.com/wp-content/uploads/2026/12/Plan-valmo-bus-web.pdf'
STOPS = [('fey', 'Le Fey-Dessous', 45.490857, 6.470656),
         ('pre', 'Le Pré', 45.469372, 6.44951),
         ('coeur', 'Crève-Cœur', 45.459834, 6.443352)]
# One column per published run. A dash denotes no service at Crève-Cœur.
# Line 1: Le Pré -> Crève-Cœur and reverse.
UP = """
0633 0643
0703 0713
0733 0743
0803 0813
0833 0843
0903 0913
0939 0949
1009 1019
1039 1049
1109 1119
1139 1149
1207 1218
1237 1248
1309 1319
1339 1349
1409 1419
1439 1449
1509 1519
1538 1548
1607 1618
1636 1646
1707 1718
1739 1749
1809 1819
1909 1919
1939 1949
2009 2019
2039 2049
2139 2149
2209 2219
2239 2249
2307 2318
2339 2349
2409 2419
"""
DOWN = """
0705 0714
0735 0744
0805 0814
0835 0844
0905 0914
0935 0944
1005 1014
1035 1044
1105 1114
1135 1144
1205 1214
1235 1244
1305 1314
1335 1344
1405 1414
1435 1444
1505 1514
1535 1544
1605 1614
1635 1644
1705 1714
1735 1744
1805 1814
1835 1844
1905 1914
1935 1944
2005 2014
2035 2044
2105 2114
2135 2144
2205 2214
2235 2244
2305 2314
2335 2344
2405 2414
2435 2444
"""
# 2 = dark green, 2bis = light green. Fey, Pré, Crève-Cœur.
FROM_FEY = """
2 0730 0739 -
2 0800 0810 -
2bis 0820 0830 0841
2 0830 0840 0850
2 0915 0925 0935
2bis 0920 0930 0941
2 1000 1009 -
2bis 1010 1020 1030
2 1030 1040 1050
2bis 1055 1105 1115
2 1115 1125 -
2bis 1140 1150 -
2 1145 1155 1205
2 1230 1240 1250
2 1310 1320 1330
2bis 1345 1355 1405
2 1359 1409 1421
2bis 1430 1440 -
2 1445 1453 1505
2 1530 1540 1552
2 1615 1623 -
2 1650 1658 1710
2bis 1700 1710 1720
2 1740 1748 -
2 1815 1823 1835
2 1900 1908 -
2bis 1940 1950 2000
2 2015 2023 2033
2bis 2035 2045 -
2 2100 2108 2118
2 2145 2153 -
2 2220 2228 2238
2 2315 2323 2333
2 2401 2409 -
"""
# Crève-Cœur, Pré, Fey.
TO_FEY = """
2 - 0749 0758
2 - 0820 0828
2bis 0851 0902 0912
2 0853 0904 0912
2 0939 0949 0958
2bis 0944 0954 1002
2 - 1019 1028
2bis 1032 1042 1052
2 1054 1104 1112
2bis 1118 1129 1138
2 - 1135 1143
2 1208 1221 1229
2 1253 1302 1310
2bis 1327 1337 1345
2 1333 1343 1351
2bis 1408 1419 1430
2 1423 1435 1445
2 1507 1519 1527
2 1555 1605 1613
2 - 1634 1642
2bis 1632 1642 1652
2 1712 1724 1732
2bis 1723 1733 1742
2 - 1800 1808
2 1838 1850 1858
2bis 1907 1917 1925
2bis 2003 2013 2022
2 2041 2051 2058
2 2124 2134 2142
2 - 2205 2213
2 2246 2256 2304
2 2341 2353 2401
"""

def build():
    write = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
    trips, times = [], []
    for group, table in enumerate((UP, DOWN, FROM_FEY, TO_FEY)):
        direction = group % 2
        stops = ['pre', 'coeur'] if group < 2 else ['fey', 'pre', 'coeur']
        if direction:
            stops.reverse()
        for number, line in enumerate(table.strip().splitlines()):
            clocks = line.split()
            route = '1' if group < 2 else clocks.pop(0)
            calls = [(s, t) for s, t in zip(stops, clocks, strict=True) if t != '-']
            if len(calls) < 2 or any(a[1] >= b[1] for a, b in zip(calls, calls[1:])):
                raise ValueError(line)
            trip = f'valmo-{group}-{number}'
            trips.append((route, 'bis' if route == '2bis' else 'winter', trip, direction))
            for seq, (stop, time) in enumerate(calls, 1):
                clock = time[:2] + ':' + time[2:] + ':00'
                times.append((trip, clock, clock, stop, seq, int(seq == len(calls)), int(seq == 1)))
    data = BytesIO()
    with ZipFile(data, 'w') as archive:
        write(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
              [('valmo', 'Valmobus', 'https://www.valmorel.com/', 'Europe/Paris')])
        write(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type,route_url',
              [(r, 'valmo', r, ('Le Pré' if r == '1' else 'Le Fey-Dessous')+' – Crève-Cœur', 3, SOURCE)
               for r in ('1', '2', '2bis')])
        write(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write(archive, 'calendar', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
              [(s, 1, 1, 1, 1, 1, 1, 1, '20261219', end) for s, end in [('winter','20270410'), ('bis','20270307')]])
        write(archive, 'trips', 'route_id,service_id,trip_id,direction_id', trips)
        write(archive, 'stop_times', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)
    return data.getvalue()

if __name__ == '__main__':
    import sys
    Path(sys.argv[1]).write_bytes(build())
