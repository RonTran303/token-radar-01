# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/RonTran303/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/RonTran303/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar whose prices are fitted, not hand-set. It reads the sealed DefiLlama snapshot in the kit, learns a log-log pricing function from the 128 protocols in it whose tokens already trade, proves that function blind twice (leave-one-out median miss x3.40 against the starter model's x5.11 and a shuffled-TVL noise control's x3.83; walk-forward x4.32), and only then ranks 200 pre-token protocols — all 40 of the watchlist plus 160 early rows — by implied value. Growth and age terms were tested as price terms and rejected blind, so growth stays a signal and age drives launch-odds cohorts instead. Every one of the snapshot's 758 protocols is accounted for in a lane (200 ranked, 416 live, 142 set aside with reasons). The dashboard carries a self-check strip that recomputes every board value from TVL, a sortable and filterable board, a detail view per protocol with the fitted working shown and its nearest priced peers, and a costed farm plan per row ending in a net-per-hour FARM / THIN / SKIP verdict under stated assumptions.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=8hgvyzyf&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
