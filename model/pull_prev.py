import json, om, pandas as pd, time
S=json.load(open("sites.json"))
H=[1,2,3,5,7]
def pull(sites, var, tag, model="ecmwf_ifs025"):
    lat=",".join(str(s[1]) for s in sites); lon=",".join(str(s[2]) for s in sites)
    hv=",".join([var]+[f"{var}_previous_day{h}" for h in H])
    frames=[]
    for a,b in [("2024-11-01","2025-03-31"),("2025-11-01","2026-03-31"),("2026-11-01","2026-11-26")]:
        url=f"https://previous-runs-api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&start_date={a}&end_date={b}&hourly={hv}&models={model}&wind_speed_unit=ms&timezone=GMT"
        j=om.get(url)
        if isinstance(j,dict): print(tag,a,"ERREUR",j.get("reason")); time.sleep(61); j=om.get(url)
        if isinstance(j,dict): continue
        for s,loc in zip(sites,j):
            h=pd.DataFrame(loc["hourly"]); h["site"]=s[0]; frames.append(h)
        print(tag,a,"ok", {k: int(pd.Series(v).notna().sum()) for k,v in j[0]["hourly"].items() if k!="time"})
        time.sleep(8)
    pd.concat(frames).to_pickle(f"data/prev_{tag}.pkl")
pull(S["wind"],"wind_speed_100m","wind")
pull(S["temp"],"temperature_2m","temp")
pull(S["temp"],"shortwave_radiation","rad")
