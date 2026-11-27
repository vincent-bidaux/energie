"""Reproduction de l'algorithme RTE de choix des jours Tempo (méthode 2016, indice 2 du 07/01/2025)."""
import numpy as np, pandas as pd
from datetime import date, timedelta

GAMMA, KAPPA = -0.1176, 8.3042

def easter(y):
    a=y%19;b=y//100;c=y%100;d=b//4;e=b%4;f=(b+8)//25;g=(b-f+1)//3;h=(19*a+b-d-g+15)%30;i=c//4;k=c%4
    l=(32+2*e+2*i-h-k)%7;m=(a+11*h+22*l)//451;mo=(h+l-7*m+114)//31;da=(h+l-7*m+114)%31+1
    return date(y,mo,da)
_H={}
def holidays(y):
    if y not in _H:
        e=easter(y)
        _H[y]={date(y,1,1),e+timedelta(1),date(y,5,1),date(y,5,8),e+timedelta(39),e+timedelta(50),date(y,7,14),date(y,8,15),date(y,11,1),date(y,11,11),date(y,12,25)}
    return _H[y]

def allowed(d: date):
    wd=d.weekday()  # 0 = lundi
    if wd==6: return {"BLUE"}
    red = wd<5 and (d.month>=11 or d.month<=3) and d not in holidays(d.year) and not (d>=date(2026,11,1) and (d.month,d.day) in ((12,24),(12,31)))
    return {"BLUE","WHITE","RED"} if red else {"BLUE","WHITE"}

def season_of(d: date):
    s=d.year if d.month>=9 else d.year-1
    return s

def normalise(net: pd.Series, temp: pd.Series, window=365, qlo=0.4, qhi=0.8, qt=0.3):
    """C_std(j) avec quantiles glissants sur l'année précédente (fenêtre stricte, sans le jour j)."""
    q4=net.shift(1).rolling(window, min_periods=300).quantile(qlo)
    q8=net.shift(1).rolling(window, min_periods=300).quantile(qhi)
    tq=temp.shift(1).rolling(window, min_periods=300).quantile(qt)
    return (net-q4)/((q8-q4)*np.exp(-GAMMA*(tq-KAPPA)))

def thresholds(jour, stock_wr, stock_r, p=None):
    p = p or {}
    a=p.get("a",4.00); b=p.get("b",0.015); c=p.get("c",0.026)
    d=p.get("d",3.15); e=p.get("e",0.010); f=p.get("f",0.031)
    return a-b*jour-c*stock_wr, d-e*jour-f*stock_r

def run_season(dates, cstd, p=None, red_cap=None, known=None):
    """Décision séquentielle sur une saison. known : dict date→couleur déjà imposée (rejoue les stocks réels)."""
    sr, sw = 22, 43
    out=[]; streak=0
    for d, c in zip(dates, cstd):
        jour=(d-date(season_of(d),9,1)).days+1
        tbr, tr = thresholds(jour, sw+sr, sr, p)
        al=allowed(d)
        col="BLUE"
        if np.isfinite(c):
            if "RED" in al and sr>0 and c>tr and streak<5: col="RED"
            elif "WHITE" in al and sw>0 and c>tbr: col="WHITE"
        if known is not None and d in known: col=known[d]
        if col=="RED": sr-=1
        if col=="WHITE": sw-=1
        streak = streak+1 if col=="RED" else (streak if d.weekday()>=5 else 0)
        out.append(col)
    return out
