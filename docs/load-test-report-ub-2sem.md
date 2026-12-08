# evalU load test at university size

Run: 2026-12-08T15:29:27.077Z · Node v22.22.0 · Intel(R) Core(TM) 5 120U · 16 GB RAM · `npm run test:scale -- 20000 2`

**Data:** 20,856 accounts (20,040 students, each in 6 classes of 40; 70 teachers, a dean and a program chair in each of the 11 colleges), 3,046 classes, and 122,452 evaluations in the open period, 74,466 of them answered (60% of the students, every staff evaluation). Plus 1 earlier semester of the same size, released and finished: 245,306 evaluations in all.

**Result:** 0 failed request(s). The first opening of the day, which also does the daily work, took **4.04 s**. Server memory: 2241.8 MB.

## The daily work and HR's results, one part at a time

Node does one thing at a time, so while a part runs on the server, everyone else waits.

| Part | Time |
|---|---|
| Copy made before each HR change (evaluations and notifications are shared, not copied) | 0.12 s |
| Checking whether daily work is due (every 5 minutes, and when somebody opens evalU): nothing due, so no copy is made | 0.00 s |
| Evaluations follow the classes (every day, and after HR changes classes or people) | 0.39 s |
| Early warnings (once a day) | 0.24 s |
| Reminders (once a day in the last 7 days) | 0.15 s |
| Participation alerts (once a day in the last 7 days) | 0.21 s |
| HR's results: every rating of the period (Overview, Reports, Patterns; runs in HR's browser) | 0.41 s |
| Preparing one student's data | 0.05 s |

## Opening evalU (best of 3)

| Who | Data | Sent (compressed) | Server and network | Then reading it, as a browser does |
|---|---|---|---|---|
| HR | 75.6 MB | 4.8 MB | 1.87 s | 0.98 s |
| VP | 0.78 MB | 0.07 MB | 0.04 s | 0.00 s |
| Dean | 9.6 MB | 0.64 MB | 0.29 s | 0.08 s |
| Program chair | 2.5 MB | 0.24 MB | 0.10 s | 0.02 s |
| Teacher | 0.16 MB | 0.01 MB | 0.02 s | 0.00 s |
| Student | 0.02 MB | 0.00 MB | 0.02 s | 0.00 s |

## Using it

| Situation | Result |
|---|---|
| HR opens a finished period on a results page (its evaluations come only then) | 1.82 s, then 0.85 s reading it; 78.7 MB (4.5 MB sent) |
| HR marks the notifications read | 0.15 s, and 4.6 MB of data comes back |
| HR renames a department (a change that is saved and makes the evaluations follow the classes) | 0.82 s, and 4.6 MB of data comes back |
| One student submits | 0.09 s |
| 50 students open evalU and submit at the same moment | all done in 5.12 s; 95% opened within 0.86 s and submitted within 4.27 s; 50 submitted |
| HR opens evalU while a student submits | HR 2.07 s; the student waits 1.67 s |

Notes: the server and the simulated users run on the same computer. The data is generated (2 semesters). HR's results are timed on the server; HR's browser runs the same calculation, so a slower computer takes longer.
