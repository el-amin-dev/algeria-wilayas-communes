# Primary sources — the *Journal Officiel* itself

These are verbatim text extracts from the two official publications that create, name and
number Algeria's 69 wilayas. They are here because ADR-023 records that this project shipped
ten wrong wilaya codes for two releases while a 11/11 agreement between secondary sources and
internal heuristics said otherwise. **A secondary source is not evidence about a legal
instrument that is published for free.**

| File | Source | Retrieved |
|---|---|---|
| `jo25-loi-26-06-art3-nouvelles-wilayas.txt` | [*JO* n°25, 5 April 2026](https://www.joradp.dz/FTP/jo-francais/2026/F2026025.pdf) — **Loi n° 26-06** du 4 avril 2026, Art. 3 (appends articles `52 bis 10`–`52 bis 20` to Loi 84-09: the eleven new wilayas and their commune lists) | 2027-01-02 |
| `jo40-decret-26-206.txt` | [*JO* n°40, 3 June 2026](https://www.joradp.dz/FTP/jo-francais/2026/F2026040.pdf) — **Décret présidentiel n° 26-206** du 25 mai 2026, Art. 1 (the names, chefs-lieux and **numbers** 59–69) | 2027-01-02 |

Extracted with `pdftotext` (`-layout` for the decree, `-raw` for the law, whichever preserved
the reading order of the two-column setting). The PDFs themselves are not committed: they are
~460 kB of government-hosted document that anyone can re-fetch from the URLs above, and a
checked-in binary nobody can diff is worse provenance than a URL plus the text it yields.

## What each one settles

**The law (`JO` n°25)** states the national totals — "soixante-neuf (69) wilayas et mille cinq
cent quarante-et-une (1541) communes" — and gives, for each new wilaya, the exact communes that
constitute it. It does **not** assign numbers or names.

**The decree (`JO` n°40)** assigns them, and it is the only source that does:

    59 Aflou · 60 Barika · 61 El Kantara · 62 Bir El Ater · 63 El Aricha · 64 Ksar Chellala
    65 Aïn Ouessara · 66 Messaad · 67 Ksar El Boukhari · 68 Bou Saâda · 69 El Abiodh Sidi Cheikh

Both are needed. Citing only the law — which is what `SOURCE_LAW` did through v2 — names the
instrument that created the wilayas and omits the one that numbered them.
