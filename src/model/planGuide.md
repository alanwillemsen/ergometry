# Ergometry

> Ergometry (https://ergometry.vercel.app) is a web app for training on the Concept2 rowing machine (erg). A workout or a training plan is written once, by training zone, and each rower sees it at their own target splits, worked out from their 2K time. This text is for AI assistants and other tools. It describes the app and the exact format of a training plan the app can import.

## The app

- **Profile**: the rower enters a 2K time, and a 6K time if they have one. The app fits a critical-power model to it and sets five training zones: UT2, UT1, AT, TR and AN.
- **Library**: the rower's saved workouts, each with their own target split for every interval.
- **Rowing**: a workout is loaded onto a Concept2 PM5 monitor over Bluetooth and rowed to a live target.
- **Plan**: a training plan as a calendar, each erg session with the rower's own splits. A plan is built in the app, followed from a Google Sheet, or imported as text.
- **Logbook**: the training done, read from the Concept2 Logbook and set against the zones.

The app runs in the browser and keeps its data there. It has no accounts and no API. A plan written elsewhere, by a coach or an AI assistant, gets in as a table of text in the format below.

## Writing a training plan the app can import

A plan is a table with one row per day. Give it to the rower as CSV in one code block. They then do one of these:

1. Copy it, open the **Plan** tab, choose **Add a plan**, then **Import a plan**, and paste it in.
2. Save it as a `.csv` file and choose that file in the same dialog.
3. Put it in a Google Sheet, and paste the sheet's address under **Follow a Google Sheet** on the Plan tab.

The Import dialog reports how many days and sessions it read, how many sessions it understood as erg workouts, and any rows it left out. If the rower sends you that report, fix the rows it names.

This text gives the format, and the checks the app makes on a plan. It does not say how much a rower should train. If the rower has not said how many days a week they can row, how long a session may be, or what they are training for, ask them, or say what you assumed.

### The table

```csv
Date,Block,Session,Session 2
2027-01-04,Accumulation,3 x 20' / 1'r UT2 sr18-20,Weights
2027-01-05,Accumulation,2 x 20' / 5'r UT1 sr20-22
2027-01-06,Accumulation,Rest
```

- **Date**: one row per day, in date order, written `YYYY-MM-DD`. The calendar shows weeks from Monday to Sunday.
- **Block**: the training block the day is in (see Blocks). A blank cell keeps the block of the row above. The column may be left out.
- **Session**, **Session 2**, and so on: every other column holds one session for that day. Leave a cell empty when there is no second session.
- Add no other columns. A column of notes or weekly totals would be read as sessions. Only a column headed `Week` or `Day` is ignored.
- Write no commas inside a cell, because a comma starts the next cell. Write no double quotes either.
- For a day off, write `Rest` or leave the day out.

### A session

A cell written in the app's workout shorthand becomes an erg workout: the rower sees their own splits for it and can load it onto the erg. Any other cell, such as `Weights`, `Rest`, `Yoga 30 min` or `Water: 12 km steady`, is kept and shown as written.

The reading is strict. If any part of a cell is not understood, the whole cell is shown as plain text and is not a workout. So write erg sessions with these parts only, in this order:

```
session = [Name: ] set [+ set ...]
set     = [COUNT x ] WORK [/ RESTr] [ZONE] [srRATE] [[note]]
set     = [COUNT x ] ( set + set ... ) [/ RESTr] [ZONE] [srRATE]
```

- **WORK**: a time or a distance. Minutes are `20'`. Other times are `m:ss`, as in `1:30` or `0:40`. Distances are `500m` or `2k`.
- **/ RESTr**: the rest after each piece, as a time ending in `r`: `/ 1'r`, `/ 1:30r`. It comes straight after the work, before the zone. A rest is always a time, never a distance. Leave it out for no rest.
- **ZONE**: `UT2`, `UT1`, `AT`, `TR` or `AN`, in capitals (see Zones). A piece with no zone is rowed at best effort, which means all-out.
- **srRATE**: the stroke rate in strokes a minute, `sr24` or a range `sr18-20`, from 14 to 50. It may be left out.
- **[note]**: a few words for the rower, shown while that piece is rowed: `[legs only]`. No commas in it.
- **+** joins sets rowed one after the other. Brackets group sets that are rowed as one and repeated.
- **Name:** text before a colon and a space names the session. The calendar lists the name in place of the line.

| Session | Meaning |
|---|---|
| `3 x 30' / 1'r UT2 sr18-20` | 3 × 30 minutes with 1 minute rest, in UT2, at 18 to 20 strokes a minute |
| `60' UT2 sr18-20` | 60 minutes without a break, in UT2 |
| `10k UT2 sr18-20` | 10,000 m in UT2 |
| `4 x 2k / 5'r AT sr24-26` | 4 × 2000 m with 5 minutes rest, in AT |
| `5 x 5' / 5'r TR sr28-30` | 5 × 5 minutes with 5 minutes rest, in TR |
| `8 x 500m / 2'r AN sr32-34` | 8 × 500 m with 2 minutes rest, in AN |
| `10 x 0:40 / 1:20r AN sr34-38` | 10 × 40 seconds with 1 minute 20 seconds rest |
| `2 x 20' / 5'r UT1 sr20-22 + 10' UT2 sr18-20` | Two sets joined with + |
| `10' UT2 sr18-20 [warm-up] + 4 x 8' / 3'r AT sr24-26 + 10' UT2 sr18-20 [cool-down]` | A warm-up and a cool-down written as sets of their own |
| `3 x (5' sr18 + 3' sr20 + 2' sr22) / 1'r UT2` | Three times through a 10-minute piece that steps up in rate. The rest, zone or rate after the brackets is for the whole group |
| `Threshold pyramid: 6' / 3'r AT sr24 + 8' / 4'r AT sr24 + 6' AT sr26` | A named session |
| `8 x 250m / 2'r` | No zone: all-out sprints, each rower's best-effort splits |
| `2k test` | A single all-out 2000 m. `6k test` and `1k test` work the same way |

Finer pace targets, which are seldom needed:

| Session | Meaning |
|---|---|
| `2' 96% AT sr24 + 2' 104% AT sr28` | A percentage before UT2, UT1 or AT is of that zone's target power: a little under AT, then a little over |
| `20' 92% CP` | 92% of the rower's critical power |
| `3' 80% effort` | 80% of the way from critical power to all-out for a piece of that length |
| `4 x 1k / 4'r redline 70%` | Each piece ends with 70% of the rower's reserve above critical power (W′) used |
| `6 x 500m / 2'r max redline 80%` | Written last on the line: best effort that never uses more than 80% of that reserve |

A `2k test` or `6k test` alone in a cell is a test. On that day the app asks the rower for their time and offers to update their profile with it, which changes the splits of every session after it.

### Mistakes that stop a session being read

Each line on the left is shown as plain text, not as a workout.

| Not read | Write instead | Why |
|---|---|---|
| `5 x 1k @ 2:05 / 3'r` | `5 x 1k / 3'r TR` | No splits, watts or heart rates. The app works out each rower's splits from the zone |
| `4 x 8' AT sr24 / 3'r` | `4 x 8' / 3'r AT sr24` | The rest comes straight after the work |
| `60 min steady state UT2` | `60' UT2` | No words outside a name or a note |
| `20' UT2, 20' UT1` | `20' UT2 + 20' UT1` | Sets are joined with +, not with commas or "then" |
| `4 x 1k / 500mr` | `4 x 1k / 3'r` | A rest is a time |
| `10 x 30s / 30sr AN` | `10 x 0:30 / 0:30r AN` | Seconds are written m:ss |

Two that are read, but not as meant:

- `60'` with no zone is an all-out hour. Give every piece a zone unless it is a test or a sprint.
- In `10' + 20' UT2` only the last set is in UT2, and the first is all-out. Write the zone on each set, `10' UT2 + 20' UT2`, or put the sets in brackets, `(10' sr18 + 20' sr20) UT2`.

### Zones

The zones are bands of power set from the rower's own profile. LT2 is the second lactate threshold, which the app takes as critical power, estimated from the 2K. LT1 is the first threshold, estimated at 87% of LT2 power. A plan never states a split. It names the zone, and each rower gets the split that fits them.

| Zone | Power | What it is for | Usual stroke rate |
|---|---|---|---|
| `UT2` | Below LT1. Target 75% of LT2 power | Easy aerobic rowing, the bulk of the training | 18 to 20 |
| `UT1` | LT1 to 95% of LT2 power. Target 90% of LT2 power | Harder aerobic rowing | 20 to 22 |
| `AT` | 95% to 105% of LT2 power. Target LT2 power | Threshold | 24 to 26 |
| `TR` | 105% of LT2 power up to 2K power | Intervals between threshold and 2K pace | 28 to 30 |
| `AN` | 2K power and above | 2K pace and faster | 32 and up |

UT2, UT1 and AT are rowed at the zone's target power. TR and AN are best effort held back by a ceiling: the app finds the fastest splits the rower can hold across the whole session, no faster than the middle of TR for `TR` or 2K pace for `AN`. With no zone there is no ceiling.

The stroke rates are those of a rower who races a 2K at 32 strokes a minute. For a rower who races at another rate, move the AT, TR and AN rates up or down by the difference. Use them as they are when the rower has given no race rate.

### Blocks

The app follows block periodization in three blocks, one after the other, ending on a test or a race:

| Block column | Also read | Usual length | Aim |
|---|---|---|---|
| `Accumulation` | `A` | 2 to 6 weeks | Aerobic base from volume: mostly long, easy rowing and little hard work |
| `Transmutation` | `T` | 2 to 4 weeks | Race fitness: less volume, more work at threshold and around 2K pace |
| `Realization` | `R`, `Taper` | 1 to 2 weeks | Taper: much less volume and a little fast work, to arrive fresh for a 2K test or race |
| `Realization (1K)` | `R (1K)` | 1 to 2 weeks | The taper before a 1000 m race or test, with shorter and faster work. Masters race over 1000 m on the water, so use it when a masters rower's plan ends on a 1K |

The app's own plan guide keeps one run of the three blocks to 12 weeks at most. A longer plan repeats them, and each run ends on a test.

For each week of a block, the calendar compares the plan with a target: the share of the week's erg work time in each zone, and the week's work time as a percentage of the plan's biggest week. Rests are not counted. These are the targets the app starts from. They are a coaching convention chosen by the app's author, not a published standard, and the rower can change them.

| Block | UT2 % | UT1 % | AT % | TR % | AN % | Volume % |
|---|---|---|---|---|---|---|
| Accumulation | 75 | 15 | 7 | 2 | 1 | 100 |
| Transmutation | 60 | 15 | 15 | 7 | 3 | 85 |
| Realization | 65 | 10 | 10 | 8 | 7 | 45 |
| Realization (1K) | 67 | 12 | 8 | 3 | 10 | 45 |

A plan built on a different mix can carry its own targets, in a table above the header row. Each row of zone percentages must add up to 100, and Volume is from 10 to 100:

```csv
Targets,UT2 %,UT1 %,AT %,TR %,AN %,Volume %
Accumulation,80,12,6,1,1,100
Transmutation,65,15,12,5,3,85
Realization,65,10,10,8,7,50
Date,Block,Session
2027-01-04,Accumulation,3 x 20' / 1'r UT2 sr18-20
```

### Hard sessions

The app counts a session as hard when it holds at least 3 minutes of work in TR or AN (high intensity), or at least 10 minutes in AT or above (threshold). Its plan builder flags a plan that breaks either of these rules, so a plan should keep to them:

- No more than 3 hard sessions in any 7 days (Seiler 2010).
- After a high-intensity session, 48 hours before the next hard session. After a threshold session, 24 hours (Stanley, Peake and Buchheit 2013). A plan has days and no times of day, so a hard session may fall on the day after a threshold session, but not on the day after a high-intensity one.

A test is a hard session too: a `2k test`, `6k test` or `1k test` counts as high intensity.

The app's own guide also breaks long steady rows into pieces of 20 minutes with a minute's rest, such as `3 x 20' / 1'r UT2 sr18-20`, unless the coach sets another length. World Rowing's 2021 guidance on low back pain links erg sessions of more than 30 minutes without a break to a higher risk of back pain. That is an association, not a proven limit.

### A complete example

Four weeks, from a Monday, ending on a 2K test:

```csv
Date,Block,Session,Session 2
2027-01-04,Accumulation,3 x 30' / 1'r UT2 sr18-20,Weights
2027-01-05,Accumulation,2 x 20' / 5'r UT1 sr20-22
2027-01-06,Accumulation,3 x 20' / 1'r UT2 sr18-20
2027-01-07,Accumulation,10' UT2 sr18-20 [warm-up] + 3 x 12' / 4'r AT sr24-26 + 10' UT2 sr18-20 [cool-down],Weights
2027-01-08,Accumulation,3 x 30' / 1'r UT2 sr18-20
2027-01-09,Accumulation,4 x 20' / 1'r UT2 sr18-20
2027-01-10,Accumulation,Rest
2027-01-11,Accumulation,3 x 30' / 1'r UT2 sr18-20,Weights
2027-01-12,Accumulation,3 x 20' / 5'r UT1 sr20-22
2027-01-13,Accumulation,Rate steps: 3 x (10' sr18 + 6' sr20 + 4' sr22) / 1'r UT2
2027-01-14,Accumulation,10' UT2 sr18-20 [warm-up] + 4 x 10' / 3'r AT sr24-26 + 10' UT2 sr18-20 [cool-down],Weights
2027-01-15,Accumulation,3 x 30' / 1'r UT2 sr18-20
2027-01-16,Accumulation,4 x 20' / 1'r UT2 sr18-20
2027-01-17,Accumulation,Rest
2027-01-18,Transmutation,3 x 20' / 1'r UT2 sr18-20,Weights
2027-01-19,Transmutation,10' UT2 sr18-20 [warm-up] + 4 x 2k / 5'r AT sr24-26 + 10' UT2 sr18-20 [cool-down]
2027-01-20,Transmutation,3 x 20' / 1'r UT2 sr18-20
2027-01-21,Transmutation,15' UT2 sr18-20 [warm-up] + 5 x 5' / 5'r TR sr28-30 + 10' UT2 sr18-20 [cool-down]
2027-01-22,Transmutation,2 x 20' / 5'r UT1 sr20-22
2027-01-23,Transmutation,15' UT2 sr18-20 [warm-up] + 8 x 500m / 2'r AN sr32-34 + 10' UT2 sr18-20 [cool-down]
2027-01-24,Transmutation,Rest
2027-01-25,Realization,2 x 20' / 1'r UT2 sr18-20
2027-01-26,Realization,15' UT2 sr18-20 [warm-up] + 4 x 1k / 5'r TR sr30-32 + 10' UT2 sr18-20 [cool-down]
2027-01-27,Realization,2 x 20' / 1'r UT2 sr18-20
2027-01-28,Realization,15' UT2 sr18-20 [warm-up] + 6 x 250m / 2'r AN sr36-38 + 10' UT2 sr18-20 [cool-down]
2027-01-29,Realization,30' UT2 sr18-20
2027-01-30,Realization,2k test
2027-01-31,Realization,Rest
```

### Before you hand a plan over

- Every row starts with a date written `YYYY-MM-DD`, and the dates cover the days asked for.
- Every erg session uses only the parts listed under A session, with the rest straight after the work.
- Every piece that is not a test or a sprint has a zone.
- No splits, watts or heart rates, and no commas or double quotes inside a cell.
- The plan is one CSV code block, with the header row first and nothing but rows after it.
