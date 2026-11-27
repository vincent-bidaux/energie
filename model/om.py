"""Appels Open-Meteo via le Worker (endpoint admin), avec cache disque."""
import json, os, subprocess, urllib.parse, hashlib, time

TOKEN = os.environ.get("TEMPO_ADMIN_TOKEN", "")  # relais admin du Worker (Open-Meteo peut refuser certaines IP)
CACHE = "data/om_cache"
os.makedirs(CACHE, exist_ok=True)

def get(url, retries=2):
    key = hashlib.sha1(url.encode()).hexdigest()
    p = f"{CACHE}/{key}.json"
    if os.path.exists(p):
        return json.load(open(p))
    proxied = "https://tempo.abpq.cc/api/admin/fetch?url=" + urllib.parse.quote(url, safe="")
    for i in range(retries + 1):
        out = subprocess.run(["curl", "-s", "-m", "180", "-H", f"Authorization: Bearer {TOKEN}", proxied], capture_output=True, text=True).stdout
        try:
            j = json.loads(out)
        except Exception:
            j = {"error": True, "reason": out[:200]}
        if isinstance(j, list) or not j.get("error"):
            json.dump(j, open(p, "w"))
            return j
        time.sleep(3)
    return j
