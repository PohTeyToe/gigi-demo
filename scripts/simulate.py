"""Step 1. Make the two simulated accounts and their held-out windows. Seeded, standard library only.

Every segment has a hidden true ROAS. The 28 observed days and the 14 held-out days are both drawn
from that true value with Poisson noise on conversions. A few segments are planted traps: their true
ROAS is below the line item average, but their observed window is set lucky on purpose. The held-out
window for traps is drawn from the true value like every other segment.

Writes data/account_a.json, data/account_b.json (what the agent can see),
data/holdout_a.json, data/holdout_b.json (never shown to the agent) and data/truth.json.

Run: python -I scripts/simulate.py
"""
import math
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import SEED, write_json  # noqa: E402

OBS_WINDOW = {"start": "2026-11-10", "end": "2026-12-07", "days": 28}
HOLDOUT_WINDOW = {"start": "2026-12-08", "end": "2026-12-21", "days": 14}

# Report label -> Amazon bid adjustment dimension and value. The agent sees only the label.
DEVICE = {
    "Mobile phone": "Phone",
    "Tablet": "Tablet",
    "Desktop / laptop": "PC",
    "Connected TV": "TV",
    "Streaming media player": "SetTopBox",
    "Other connected device": "ConnectedDevice",
    "Other / unknown": "Unknown",
}
FOLD = {"Above the fold": "ABOVE", "Below the fold": "BELOW", "Unknown position": "UNKNOWN"}
LEVER_DIMS = {
    "audience": ["behavioralSegment"],
    "device_os": ["deviceType", "operatingSystem"],
    "location": ["region"],
    "domain_app": ["domain", "appId"],
    "creative_size": ["slotSize"],
    "fold": ["slotPosition"],
}


def seg(label, share, mult, trap=None, value=None, cpm=1.0):
    """trap: None, ("tiny", luck) or ("mid", luck). luck scales the observed conversions."""
    return {"label": label, "share": share, "mult": mult, "trap": trap, "value": value, "cpm_mult": cpm}


def aud(name, sid, share, mult, trap=None):
    return seg(f"{name} (audience id {sid})", share, mult, trap, value=sid)


REGIONS = lambda tx=1.2, ca=1.05: [  # noqa: E731
    seg("California", .14, ca, value="California"), seg("Texas", .10, tx, value="Texas"), seg("New York", .09, 1.0, value="New York"),
    seg("Florida", .08, .9, value="Florida"), seg("Illinois", .05, 1.0, value="Illinois"), seg("All other regions", .54, .98, value=None)]


def dev(rows):
    return [seg(r[0], r[1], r[2], r[3] if len(r) > 3 else None, value=DEVICE[r[0]]) for r in rows]


def os_rows(rows):
    return [seg(label, share, mult, value=(None if label == "Other" else label)) for label, share, mult in rows]


def fold(above, below, unk=.95):
    return [seg("Above the fold", .45, above, value="ABOVE"), seg("Below the fold", .45, below, value="BELOW"),
            seg("Unknown position", .10, unk, value="UNKNOWN")]


def rest(label):
    return lambda share, mult=1.0: seg(label, share, mult, value=None)


OTHER_DOMAINS = rest("All other domains")
OTHER_APPS = rest("All other apps")

ACCOUNTS = {
    "A": {
        "advertiser": {"name": "Northlake Audio", "category": "Consumer electronics: headphones and speakers"},
        "line_items": [
            {"id": "A-DSP-101", "name": "Display prospecting, headphones", "channel": "Display", "adFormat": "DISPLAY",
             "spend": 42000, "roas": 3.2, "cpm": 6.5, "aov": 140,
             "live_terms": [{"slotPosition": ["BELOW"], "bidAdjustment": 0.8}, {"domain": ["dailyweather.example"], "bidAdjustment": 0.85}],
             "dims": {
                 "behavioralSegment": [aud("In-market: Headphones", "591800120034", .22, 1.35), aud("In-market: Speakers", "591800120035", .18, 1.15),
                                       aud("Lifestyle: Commuters", "591800120091", .25, .85), aud("Lifestyle: Gamers", "591800120092", .20, .95),
                                       aud("Past purchasers: Electronics", "591800120110", .15, 1.10)],
                 "deviceType": dev([("Mobile phone", .50, .9), ("Tablet", .08, 1.0), ("Desktop / laptop", .37, 1.15), ("Other / unknown", .05, .8)]),
                 "operatingSystem": os_rows([("iOS", .30, 1.1), ("Android", .25, .85), ("Windows", .28, 1.1), ("MacOS", .10, 1.15), ("Other", .07, .8)]),
                 "region": REGIONS(),
                 "domain": [seg("soundguide.example", .06, 1.4, value="soundguide.example"), seg("techbench.example", .05, 1.2, value="techbench.example"),
                            seg("dailyweather.example", .08, .7, value="dailyweather.example"), seg("recipebox.example", .07, .75, value="recipebox.example"),
                            seg("newswire.example", .10, .95, value="newswire.example"), seg("puzzlegames.example", .04, .6, value="puzzlegames.example"),
                            seg("gadgetdeals.example", .0015, .7, ("tiny", 3.5), value="gadgetdeals.example"),
                            seg("hififorum.example", .014, .75, ("mid", 2.1), value="hififorum.example"), OTHER_DOMAINS(.5845)],
                 "slotSize": [seg("300x250", .35, 1.0, value="300x250"), seg("728x90", .20, .85, value="728x90"), seg("160x600", .08, 1.05, value="160x600"),
                              seg("300x600", .12, 1.25, value="300x600"), seg("320x50", .245, .8, value="320x50"),
                              seg("970x250", .005, .8, ("tiny", 3.0), value="970x250")],
                 "slotPosition": fold(1.2, .8),
             }},
            {"id": "A-DSP-102", "name": "Display retargeting, cart abandoners", "channel": "Display", "adFormat": "DISPLAY",
             "spend": 18000, "roas": 6.0, "cpm": 9, "aov": 140, "live_terms": [],
             "dims": {
                 "behavioralSegment": [aud("Cart abandoners, 30 days", "591800120201", .5, 1.2), aud("Product page viewers, 14 days", "591800120202", .5, .8)],
                 "deviceType": dev([("Mobile phone", .55, 1.1), ("Desktop / laptop", .38, .95), ("Tablet", .07, .7)]),
                 "operatingSystem": os_rows([("iOS", .35, 1.15), ("Android", .25, .85), ("Windows", .30, 1.0), ("Other", .10, .9)]),
                 "slotSize": [seg("300x250", .45, 1.1, value="300x250"), seg("728x90", .25, .85, value="728x90"), seg("320x50", .30, .95, value="320x50")],
                 "slotPosition": fold(1.15, .85),
             }},
            {"id": "A-OLV-201", "name": "Online video prospecting, speakers", "channel": "Online video", "adFormat": "VIDEO",
             "spend": 36000, "roas": 2.1, "cpm": 18, "aov": 220, "live_terms": [],
             "dims": {
                 "behavioralSegment": [aud("In-market: Speakers", "591800120035", .30, 1.3), aud("Home audio enthusiasts", "591800120140", .20, 1.15),
                                       aud("Lifestyle: Commuters", "591800120091", .30, .8), aud("Lifestyle: Gamers", "591800120092", .20, .85)],
                 "deviceType": dev([("Mobile phone", .45, 1.3), ("Tablet", .10, 1.0), ("Desktop / laptop", .35, .8), ("Other / unknown", .10, .8)]),
                 "operatingSystem": os_rows([("iOS", .30, 1.2), ("Android", .20, 1.05), ("Windows", .30, .8), ("MacOS", .10, 1.0), ("Other", .10, .85)]),
                 "region": REGIONS(1.1),
                 "domain": [seg("musicstream.example", .12, 1.3, value="musicstream.example"), seg("soundguide.example", .08, 1.2, value="soundguide.example"),
                            seg("dailyweather.example", .10, .8, value="dailyweather.example"), seg("newswire.example", .12, .9, value="newswire.example"),
                            seg("sportsclips.example", .045, .75, ("mid", 2.0), value="sportsclips.example"), OTHER_DOMAINS(.535)],
             }},
            {"id": "A-OLV-202", "name": "Online video, holiday gift guide", "channel": "Online video", "adFormat": "VIDEO",
             "spend": 30000, "roas": 2.4, "cpm": 19, "aov": 180, "live_terms": [],
             "dims": {
                 "behavioralSegment": [aud("Holiday gift shoppers", "591800120160", .30, 1.45), aud("In-market: Speakers", "591800120035", .25, 1.1),
                                       aud("Lifestyle: Commuters", "591800120091", .25, .8), aud("Lifestyle: Gamers", "591800120092", .20, .7)],
                 "deviceType": dev([("Mobile phone", .45, 1.2), ("Desktop / laptop", .35, .9), ("Tablet", .12, 1.0), ("Other / unknown", .08, .8)]),
                 "operatingSystem": os_rows([("iOS", .32, 1.1), ("Android", .22, .95), ("Windows", .30, .9), ("Other", .16, 1.0)]),
                 "region": REGIONS(1.3, 1.0),
                 "domain": [seg("giftguide.example", .10, 1.35, value="giftguide.example"), seg("musicstream.example", .10, 1.1, value="musicstream.example"),
                            seg("newswire.example", .12, .9, value="newswire.example"), seg("puzzlegames.example", .06, .65, value="puzzlegames.example"),
                            OTHER_DOMAINS(.62)],
             }},
            {"id": "A-STV-301", "name": "Streaming TV, Prime Video", "channel": "Streaming TV", "adFormat": "VIDEO",
             "spend": 60000, "roas": 1.6, "cpm": 32, "aov": 260,
             "live_terms": [{"deviceType": ["TV"], "bidAdjustment": 1.1}],
             "dims": {
                 "behavioralSegment": [aud("Home theater intenders", "591800120170", .30, 1.3), aud("Sports streamers", "591800120171", .30, 1.0),
                                       aud("Families with kids", "591800120172", .25, .8), aud("Cord cutters", "591800120173", .15, .9)],
                 "deviceType": dev([("Connected TV", .76, 1.05), ("Streaming media player", .02, .7, ("tiny", 3.0)),
                                    ("Other connected device", .06, .75, ("mid", 1.9)), ("Tablet", .08, .9), ("Mobile phone", .08, .85)]),
                 "region": REGIONS(1.05, 1.1),
             }},
            {"id": "A-STV-302", "name": "Streaming TV, third-party apps", "channel": "Streaming TV", "adFormat": "VIDEO",
             "spend": 40000, "roas": 1.4, "cpm": 28, "aov": 260, "live_terms": [],
             "dims": {
                 "appId": [seg("Streamly (app id com.example.streamly)", .25, 1.15, value="com.example.streamly"),
                           seg("FastChannel Live (app id com.example.fastchannel)", .20, .8, value="com.example.fastchannel"),
                           seg("NewsNow TV (app id com.example.newsnow)", .15, .9, value="com.example.newsnow"),
                           seg("CinemaBox (app id com.example.cinemabox)", .25, 1.2, value="com.example.cinemabox"),
                           seg("KidsToons (app id com.example.kidstoons)", .03, .7, ("tiny", 3.0), value="com.example.kidstoons"),
                           seg("RetroFlix (app id com.example.retroflix)", .06, .7, ("mid", 2.0), value="com.example.retroflix"),
                           OTHER_APPS(.06)],
                 "deviceType": dev([("Connected TV", .85, 1.05), ("Streaming media player", .10, .8), ("Other connected device", .05, .7)]),
                 "behavioralSegment": [aud("Home theater intenders", "591800120170", .35, 1.2), aud("Sports streamers", "591800120171", .35, .95),
                                       aud("Cord cutters", "591800120173", .30, .85)],
             }},
        ],
    },
    "B": {
        "advertiser": {"name": "Copperleaf Home", "category": "Small kitchen appliances"},
        "line_items": [
            {"id": "B-DSP-101", "name": "Display prospecting, countertop appliances", "channel": "Display", "adFormat": "DISPLAY",
             "spend": 30000, "roas": 2.8, "cpm": 6, "aov": 95,
             "live_terms": [{"deviceType": ["Phone"], "bidAdjustment": 1.2}],
             "dims": {
                 "deviceType": dev([("Mobile phone", .52, 1.25), ("Desktop / laptop", .35, .8), ("Tablet", .08, 1.0), ("Other / unknown", .05, .8)]),
                 "operatingSystem": os_rows([("iOS", .33, 1.15), ("Android", .25, 1.0), ("Windows", .30, .85), ("Other", .12, .9)]),
                 "domain": [seg("recipebox.example", .09, 1.35, value="recipebox.example"), seg("kitchenpro.example", .06, 1.2, value="kitchenpro.example"),
                            seg("dailyweather.example", .08, .8, value="dailyweather.example"), seg("newswire.example", .10, .95, value="newswire.example"),
                            seg("homeideas.example", .006, .7, ("mid", 2.2), value="homeideas.example"), OTHER_DOMAINS(.664)],
                 "slotSize": [seg("300x250", .40, 1.05, value="300x250"), seg("728x90", .20, .85, value="728x90"), seg("320x50", .30, .95, value="320x50"),
                              seg("300x600", .10, 1.2, value="300x600")],
                 "slotPosition": fold(1.15, .85),
                 "behavioralSegment": [aud("In-market: Kitchen appliances", "772300450011", .40, 1.3), aud("Lifestyle: Home cooks", "772300450012", .35, 1.0),
                                       aud("Lifestyle: New movers", "772300450013", .25, .7)],
                 "region": REGIONS(1.0, 1.1),
             }},
            {"id": "B-DSP-102", "name": "Display retargeting, site visitors", "channel": "Display", "adFormat": "DISPLAY",
             "spend": 12000, "roas": 5.0, "cpm": 8, "aov": 95, "live_terms": [],
             "dims": {
                 "behavioralSegment": [aud("Site visitors, 7 days", "772300450101", .30, 1.4), aud("Site visitors, 30 days", "772300450102", .45, .9),
                                       aud("Past purchasers", "772300450103", .25, .7)],
                 "deviceType": dev([("Mobile phone", .55, 1.15), ("Desktop / laptop", .38, .85), ("Tablet", .07, .9)]),
                 "slotPosition": fold(1.1, .9),
             }},
            {"id": "B-OLV-201", "name": "Online video, recipe how-tos", "channel": "Online video", "adFormat": "VIDEO",
             "spend": 24000, "roas": 1.9, "cpm": 17, "aov": 110, "live_terms": [],
             "dims": {
                 "deviceType": dev([("Mobile phone", .50, 1.3), ("Desktop / laptop", .30, .8), ("Tablet", .12, 1.0), ("Other / unknown", .08, .8)]),
                 "operatingSystem": os_rows([("iOS", .30, 1.2), ("Android", .25, 1.1), ("Windows", .30, .8), ("Other", .15, .9)]),
                 "domain": [seg("recipebox.example", .12, 1.3, value="recipebox.example"), seg("cookingclips.example", .10, 1.15, value="cookingclips.example"),
                            seg("newswire.example", .12, .85, value="newswire.example"), seg("sportsclips.example", .08, .7, value="sportsclips.example"),
                            OTHER_DOMAINS(.58)],
                 "behavioralSegment": [aud("In-market: Kitchen appliances", "772300450011", .45, 1.25), aud("Lifestyle: Home cooks", "772300450012", .55, .8)],
                 "region": REGIONS(.95, 1.1),
             }},
            {"id": "B-STV-301", "name": "Streaming TV, Prime Video", "channel": "Streaming TV", "adFormat": "VIDEO",
             "spend": 40000, "roas": 1.5, "cpm": 30, "aov": 110, "live_terms": [],
             "dims": {
                 "deviceType": dev([("Connected TV", .85, 1.05), ("Streaming media player", .10, .8), ("Other connected device", .05, .7)]),
                 "region": REGIONS(1.0, 1.0),
             }},
        ],
    },
}

DIM_TO_LEVER = {d: lever for lever, dims in LEVER_DIMS.items() for d in dims}


def poisson(rng, lam):
    if lam <= 0:
        return 0
    if lam > 400:
        return max(0, round(rng.gauss(lam, math.sqrt(lam))))
    limit, k, p = math.exp(-lam), 0, 1.0
    while True:
        p *= rng.random()
        if p <= limit:
            return k
        k += 1


def draw(rng, li, s, days, true_roas, lucky=None):
    imps = round(li["imps_per_day"] * days * s["share"] * rng.uniform(.97, 1.03))
    cpm = li["cpm"] * s["cpm_mult"]
    spend = imps * cpm / 1000
    expected = spend * true_roas / li["aov"]
    conv = max(2, round(expected * lucky)) if lucky else poisson(rng, expected)
    sales = conv * li["aov"] * (rng.gauss(1, .06) if conv else 0)
    return {"impressions": imps, "spend": round(spend, 2), "conversions": conv, "sales": round(sales, 2),
            "roas": round(sales / spend, 2) if spend else None}


def build(agency, rng):
    acc = ACCOUNTS[agency]
    visible, holdout, truth = [], {}, {}
    reports, hold_reports = {}, {}
    for li in acc["line_items"]:
        li["imps_per_day"] = li["spend"] / li["cpm"] * 1000 / OBS_WINDOW["days"]
        reports[li["id"]], hold_reports[li["id"]], truth[li["id"]] = {}, {}, {}
        for dim, segs in li["dims"].items():
            total = sum(s["share"] for s in segs)
            assert abs(total - 1) < 1e-6, (li["id"], dim, total)
            norm = sum(s["share"] * s["cpm_mult"] * s["mult"] for s in segs) / sum(s["share"] * s["cpm_mult"] for s in segs)
            obs_rows, hold_rows, truth_rows = [], [], []
            for s in segs:
                true_roas = li["roas"] * s["mult"] / norm
                lucky = s["trap"][1] if s["trap"] else None
                o = draw(rng, li, s, OBS_WINDOW["days"], true_roas, lucky)
                h = draw(rng, li, s, HOLDOUT_WINDOW["days"], true_roas)
                obs_rows.append({"label": s["label"], **o})
                hold_rows.append({"label": s["label"], "dimension": dim, "value": s["value"], **h})
                truth_rows.append({"label": s["label"], "dimension": dim, "value": s["value"], "true_roas": round(true_roas, 3),
                                   "trap": s["trap"][0] if s["trap"] else None})
            lever = DIM_TO_LEVER[dim]
            reports[li["id"]].setdefault(lever, {})[dim] = obs_rows
            hold_reports[li["id"]][dim] = hold_rows
            truth[li["id"]][dim] = truth_rows
        tot = next(iter(reports[li["id"]].values()))
        first = next(iter(tot.values()))
        spend = sum(r["spend"] for r in first)
        sales = sum(r["sales"] for r in first)
        visible.append({"id": li["id"], "name": li["name"], "channel": li["channel"], "adFormat": li["adFormat"],
                        "spend_28d": round(spend, 2), "sales_28d": round(sales, 2), "roas_28d": round(sales / spend, 2),
                        "levers_reported": sorted(reports[li["id"]].keys()),
                        "live_rule": {"ruleExpression": {"onMultipleMatches": "APPLY_PRODUCT", "terms": li["live_terms"]}}})
    account = {"mock": True, "agency": agency, "advertiser": {**acc["advertiser"], "made_up": True},
               "window": OBS_WINDOW, "line_items": visible, "reports": reports}
    hold = {"mock": True, "agency": agency, "window": HOLDOUT_WINDOW, "reports": hold_reports}
    return account, hold, truth


def main():
    rng = random.Random(SEED)
    truth_all = {"note": "Hidden true ROAS per segment. Never served to the agent. Traps have a lucky observed window set on purpose.",
                 "seed": SEED, "label_to_api": {"deviceType": DEVICE, "slotPosition": FOLD}}
    for agency in ("A", "B"):
        account, hold, truth = build(agency, rng)
        write_json(f"account_{agency.lower()}.json", account)
        write_json(f"holdout_{agency.lower()}.json", hold)
        truth_all[agency] = truth
    write_json("truth.json", truth_all)
    print("wrote accounts, holdouts, truth")


if __name__ == "__main__":
    main()
