"""Public spot candles, UTC, no account access."""
import subprocess,json,datetime,pathlib
def epoch(day):
    return int(datetime.datetime.fromisoformat(day+'T00:00:00+00:00').timestamp()*1000)
step=14400000
end=epoch('2026-12-19')
import sys
for asset in (sys.argv[1:] or ['BTC','ETH','SOL','BNB','XRP','ADA']):
    if not asset.isalpha(): raise ValueError(asset)
    start=epoch('2021-01-01')
    rows=[]
    while start<end:
        url=f'https://data-api.binance.vision/api/v3/klines?symbol={asset}USDT&interval=4h&startTime={start}&limit=1000'
        data=json.loads(subprocess.check_output(['curl','-fsS','--retry','3',url]))
        if not data: raise ValueError(start)
        for row in data:
            if start>=end: break
            if row[0]!=start: raise ValueError((start,row[0]))
            rows.append(','.join(map(str,row[:6])))
            start+=step
    pathlib.Path(f'data/historical/{asset}-spot.csv').write_text('\n'.join(rows))
    print(asset,len(rows),flush=True)
