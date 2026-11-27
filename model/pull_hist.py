import json, om, pandas as pd
S=json.load(open("sites.json"))
def pull(sites, hourly, tag):
    lat=",".join(str(s[1]) for s in sites); lon=",".join(str(s[2]) for s in sites)
    frames=[]
    for y in range(2016, 2027):
        end = f"{y}-12-31" if y<2026 else "2026-11-25"
        url=f"https://archive-api.open-meteo.com/v1/archive?latitude={lat}&longitude={lon}&start_date={y}-01-01&end_date={end}&hourly={hourly}&wind_speed_unit=ms&timezone=GMT"
        j=om.get(url)
        if isinstance(j,dict) and j.get("error"): print(tag,y,"ERREUR",j.get("reason")); continue
        for s,loc in zip(sites,j):
            h=pd.DataFrame(loc["hourly"]); h["site"]=s[0]; frames.append(h)
        print(tag,y,"ok",len(j[0]["hourly"]["time"]))
    pd.concat(frames).to_pickle(f"data/om_{tag}.pkl")
pull(S["wind"],"wind_speed_100m","wind")
pull(S["temp"],"temperature_2m,shortwave_radiation","temp")
