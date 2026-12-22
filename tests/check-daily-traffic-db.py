"""Check persistence, aggregation and date filtering of the production SQL."""
import pathlib
import re
import sqlite3
import tempfile

root=pathlib.Path(__file__).resolve().parents[1]
src=(root/'android/app/src/main/java/com/avatun/mobile/AvaTrafficHistory.kt').read_text()
schema=re.search(r'created.execSQL\("([^"]+)"\)',src).group(1)
insert=re.search(r'd.execSQL\("(INSERT OR IGNORE[^"]+)"',src).group(1)
update=re.search(r'd.execSQL\("(UPDATE daily[^"]+)"',src).group(1)
query=re.search(r'd.rawQuery\("([^"]+)"',src).group(1)
with tempfile.TemporaryDirectory() as t:
    db=t+'/history.db'
    a=sqlite3.connect(db)
    a.execute(schema)
    for day,eng,up,down in [
        ('2026-10-23','xray',50,60),('2026-10-24','xray',1,2),
        ('2026-12-20','xray',100,200),('2026-12-20','xray',2,3),
        ('2026-12-20','wireguard',4,5),('2026-12-21','xray',0,0),
    ]:
        with a:
            a.execute(insert,(day,eng))
            a.execute(update,(up,down,1,0,day,eng))
    a.close()
    b=sqlite3.connect(db)
    b.execute("DELETE FROM daily WHERE day < ?",('2026-10-24',))
    b.commit()
    assert b.execute(query,('2026-12-20','2026-12-21')).fetchall()==[
        ('2026-12-20','wireguard',4,5,1,0),('2026-12-20','xray',102,203,2,0),
        ('2026-12-21','xray',0,0,1,0)]
    assert b.execute(query,('2026-10-23','2026-10-24')).fetchall()==[
        ('2026-10-24','xray',1,2,1,0)]
    b.close()
print('Daily history SQL: persistence, aggregation, inclusive range, zero vs missing and retention PASS')
