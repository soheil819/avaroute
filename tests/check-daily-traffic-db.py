"""Check persistence, aggregation and date filtering of the production SQL."""
import pathlib
import re
import sqlite3
import tempfile

root=pathlib.Path(__file__).resolve().parents[1]
src=(root/'android/app/src/main/java/com/avatun/mobile/AvaTrafficHistory.kt').read_text()
schema=re.search(r'created.execSQL\("([^"]+)"\)',src).group(1)
insert=re.search(r'd.execSQL\("(INSERT OR IGNORE INTO daily VALUES[^"]+)"',src).group(1)
update=re.search(r'd.execSQL\("(UPDATE daily[^"]+)"',src).group(1)
query=re.search(r'd.rawQuery\("(SELECT day,engine,up,down,samples,gaps[^"]+)"',src).group(1)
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

# Compare only validated paired intervals, and distinguish missing from zero.
cschema=re.search(r'created.execSQL\("(CREATE TABLE IF NOT EXISTS comparison \([^"]+)"\)',src).group(1)
cinsert=re.search(r'd.execSQL\("(INSERT OR IGNORE INTO comparison VALUES[^"]+)"',src).group(1)
cupdate=re.search(r'd.execSQL\("(UPDATE comparison SET[^"]+)"',src).group(1)
cquery=re.search(r'd.rawQuery\("(SELECT day,SUM\(phone\)[^"]+)"',src).group(1)
with tempfile.TemporaryDirectory() as t:
    a=sqlite3.connect(t+'/comparison.db')
    a.execute(cschema)
    for day,eng,phone,server,intervals,gaps in [
        ('2026-10-23','xray',9,10,1,0),
        ('2026-12-20','xray',100,125,1,0),
        ('2026-12-20','xray',25,20,1,0),
        ('2026-12-20','wireguard',10,10,1,0),
        ('2026-12-21','xray',0,0,0,1),
        ('2026-12-22','xray',0,0,1,0),
    ]:
        with a:
            a.execute(cinsert,(day,eng))
            a.execute(cupdate,(phone,server,intervals,gaps,day,eng))
    a.execute("DELETE FROM comparison WHERE day < ?",('2026-10-24',))
    a.commit()
    assert a.execute(cquery,('2026-12-19','2026-12-22')).fetchall()==[
        ('2026-12-20',135,155,3,0),('2026-12-21',0,0,0,1),('2026-12-22',0,0,1,0)]
    a.close()
print('Comparison SQL: paired aggregation, gaps vs zero, range and pruning PASS')

lschema=re.search(r'created.execSQL\("(CREATE TABLE IF NOT EXISTS comparison_live [^"]+)"\)',src).group(1)
linsert=re.search(r'execSQL\("(INSERT OR REPLACE INTO comparison_live VALUES[^"]+)"',src).group(1)
lquery=re.search(r'd.rawQuery\("(SELECT status,phoneAt[^"]+)"',src).group(1)
with sqlite3.connect(':memory:') as a:
    a.execute(lschema)
    a.execute(linsert,('xray','checking',1000,0,0,0,0,0,0,0,0,0))
    a.execute(linsert,('xray','matched',62000,61000,61000,10,20,30,35,1,0,0))
    a.execute(linsert,('wireguard','no-account',65000,0,5000,2,3,0,0,0,0,0))
    assert a.execute(lquery,('xray',)).fetchall()==[('matched',62000,61000,61000,10,20,30,35,1,0,0)]
    a.execute(linsert,('xray','closed',62000,61000,61000,10,20,30,35,1,0,0))
    assert a.execute(lquery,('xray',)).fetchone()[0]=='closed'
    assert a.execute(lquery,('wireguard',)).fetchone()[0]=='no-account'
    assert a.execute(lquery,('openvpn',)).fetchall()==[]
print('Live SQL: one latest row per engine, closing and absent engine PASS')

# Manual totals remain separate, ranges are exact and are never summed with
# overlapping days. Replacement/deletion target a single inclusive range.
mschema=re.search(r'created.execSQL\("(CREATE TABLE IF NOT EXISTS manual_server [^"]+)"\)',src).group(1)
minsert=re.search(r'execSQL\("(INSERT OR REPLACE INTO manual_server VALUES[^"]+)"',src).group(1)
mquery=re.search(r'd.rawQuery\("(SELECT from_day,to_day,server,same_scope[^"]+)"',src).group(1)
with tempfile.TemporaryDirectory() as t:
    file=t+'/manual.db'
    a=sqlite3.connect(file)
    a.execute(mschema)
    for row in [('2026-10-23','2026-10-23',1,1),
                ('2026-12-20','2026-12-20',9,1),
                ('2026-12-20','2026-12-20',10,1),
                ('2026-12-21','2026-12-21',0,0),
                ('2026-12-20','2026-12-22',15,1),
                ('2026-12-19','2026-12-22',28,1)]:
        a.execute(minsert,row)
    a.commit()
    a.close()
    b=sqlite3.connect(file)
    b.execute("DELETE FROM manual_server WHERE from_day < ?",('2026-10-24',))
    assert b.execute(mquery,('2026-12-20','2026-12-22')*2).fetchall()==[
      ('2026-12-20','2026-12-20',10,1),
      ('2026-12-20','2026-12-22',15,1),
      ('2026-12-21','2026-12-21',0,0)]
    assert b.execute(mquery,('2026-12-20','2026-12-21')*2).fetchall()==[
      ('2026-12-20','2026-12-20',10,1),
      ('2026-12-21','2026-12-21',0,0)]
    b.execute("DELETE FROM manual_server WHERE from_day=? AND to_day=?",('2026-12-20','2026-12-22'))
    assert b.execute(mquery,('2026-12-20','2026-12-22')*2).fetchall()==[
      ('2026-12-20','2026-12-20',10,1),('2026-12-21','2026-12-21',0,0)]
    assert b.execute(mquery,('2026-10-23','2026-10-24')*2).fetchall()==[]
    b.close()
print('Manual SQL: exact range, explicit zero, persistence, replacement, overlapping periods, deletion, pruning PASS')

# Reset is atomic and generation-checked across independent SQLite writers.
eschema=re.search(r'created.execSQL\("(CREATE TABLE IF NOT EXISTS comparison_epoch [^"]+)"\)',src).group(1)
einsert=re.search(r'created.execSQL\("(INSERT OR IGNORE INTO comparison_epoch [^"]+)"\)',src).group(1)
eupdate=re.search(r'd.execSQL\("(UPDATE comparison_epoch [^"]+)"\)',src).group(1)
assert 'if(epoch(d)!=generation)return@runCatching' in src and src.count('if(epoch(d)!=generation)return@runCatching')==2
with tempfile.TemporaryDirectory() as t:
    path=t+'/reset.db'
    a=sqlite3.connect(path); b=sqlite3.connect(path)
    for statement in [schema,cschema,lschema,mschema,eschema,einsert]: a.execute(statement)
    with a:
        a.execute(insert,('2026-12-22','xray')); a.execute(update,(10,20,1,0,'2026-12-22','xray'))
        a.execute(cinsert,('2026-12-22','xray')); a.execute(cupdate,(30,33,1,0,'2026-12-22','xray'))
        a.execute(linsert,('xray','matched',62000,61000,61000,10,20,30,33,1,0,0))
        a.execute(minsert,('2026-12-22','2026-12-22',42,1))
    stale=b.execute('SELECT epoch FROM comparison_epoch WHERE id=1').fetchone()[0]
    with a:
        a.execute(eupdate);a.execute('DELETE FROM comparison');a.execute('DELETE FROM comparison_live')
    # Mimic the same transaction fence the Kotlin writer uses.
    b.execute('BEGIN IMMEDIATE')
    assert b.execute('SELECT epoch FROM comparison_epoch WHERE id=1').fetchone()[0]!=stale
    b.rollback()
    assert b.execute('SELECT COUNT(*) FROM comparison').fetchone()[0]==0
    assert b.execute('SELECT COUNT(*) FROM comparison_live').fetchone()[0]==0
    assert b.execute('SELECT up,down FROM daily').fetchone()==(10,20)
    assert b.execute('SELECT server FROM manual_server').fetchone()==(42,)
    a.close();b.close()
print('Comparison reset SQL: active generation fence and preserved phone/manual history PASS')
