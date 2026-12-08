# evalU load test at university size

Run: 2026-12-08T14:48:21.662Z · Node v22.22.0 · Intel(R) Core(TM) 5 120U · 16 GB RAM · `npm run test:scale`

**Data:** 20,856 accounts (20,040 students, each in 6 classes of 40; 70 teachers, a dean and a program chair in each of the 11 colleges), 3,046 classes, and 122,452 evaluations in the open period, 74,466 of them answered (60% of the students, every staff evaluation).

**Result:** 0 failed request(s). The first opening of the day, which also does the daily work, took **9.81 s**. Server memory: 1780.1 MB.

## The daily work and HR's results, one part at a time

Node does one thing at a time, so while a part runs on the server, everyone else waits.

| Part | Time |
|---|---|
| Copy made before each HR change (evaluations and notifications are shared, not copied) | 0.36 s |
| Checking whether daily work is due (every 5 minutes, and when somebody opens evalU): nothing due, so no copy is made | 0.00 s |
| Evaluations follow the classes (every day, and after HR changes classes or people) | 0.79 s |
| Early warnings (once a day) | 0.23 s |
| Reminders (once a day in the last 7 days) | 0.15 s |
| Participation alerts (once a day in the last 7 days) | 0.37 s |
| HR's results: every rating of the period (Overview, Reports, Patterns; runs in HR's browser) | 0.91 s |
| Preparing one student's data | 0.08 s |

## Opening evalU (best of 3)

| Who | Data | Sent (compressed) | Time |
|---|---|---|---|
| HR | 75.8 MB | 4.8 MB | 3.91 s |
| VP | 1.0 MB | 0.10 MB | 0.10 s |
| Dean | 2.4 MB | 0.26 MB | 0.23 s |
| Program chair | 2.4 MB | 0.24 MB | 0.24 s |
| Teacher | 0.05 MB | 0.01 MB | 0.03 s |
| Student | 0.01 MB | 0.00 MB | 0.02 s |

## Using it

| Situation | Result |
|---|---|
| HR marks the notifications read | 0.20 s, and 4.5 MB of data comes back |
| HR renames a department (a change that is saved and makes the evaluations follow the classes) | 1.22 s, and 4.5 MB of data comes back |
| One student submits | 0.07 s |
| 50 students open evalU and submit at the same moment | all done in 5.95 s; 95% opened within 1.31 s and submitted within 4.69 s; 50 submitted |
| HR opens evalU while a student submits | HR 3.79 s; the student waits 2.77 s |

Notes: the server and the simulated users run on the same computer. The data is generated (one semester; earlier semesters would add to HR's data). HR's results are timed on the server; HR's browser runs the same calculation, so a slower computer takes longer.
