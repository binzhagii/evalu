# Sample class lists: one per department (1000 rows in all)

Made-up people, in the same format as `../class-list-example.csv`, plus the optional columns
`subject code`, `type of class` and `student department`. The Registrar/ARC sends one list per department,
and evalU puts the new teachers of a list in the department chosen for it, so each department has its own file.

| File | Rows | What it shows |
|---|---|---|
| class-list-SIT.csv | 120 | lecture and laboratory of the same section; OJT (not evaluated) |
| class-list-SBAA.csv | 110 | lectures; Business Practicum (not evaluated) |
| class-list-SCJPS.csv | 90 | laboratory; Educational Field Trip (not evaluated) |
| class-list-SOD.csv | 70 | Clinical – Dentistry, laboratory, lecture |
| class-list-SEA.csv | 100 | a teacher name with a comma in quotes ("Dela Cruz, Ramon") |
| class-list-SIHTM.csv | 80 | kitchen laboratory; Hotel Internship (not evaluated) |
| class-list-SOL.csv | 50 | Law: the Graduate School / Law tool |
| class-list-SNS.csv | 100 | Clinical – Physical Therapy, Clinical – Medical Technology, laboratory |
| class-list-SON.csv | 100 | Nursing skills laboratory and hospital duty (Clinical Instructor tools), a lecture |
| class-list-STELA.csv | 90 | general education classes whose students are from SIT and SBAA |
| class-list-GS.csv | 40 | Graduate School |
| class-list-BE.csv | 50 | Basic Education (Grade 7 and Grade 10) |
| staff-SON-clinical-instructors.csv | 1 | the Nursing Clinical Instructor (People & sign-in → import staff) |

How to use them (Class lists → Import a class list):

1. Import `staff-SON-clinical-instructors.csv` first under **People & sign-in**. A class list makes every new teacher
   "faculty"; only the staff list makes someone a Clinical Instructor, who is rated with the Nursing CI tools.
2. For each file, choose its department under **Department of this list**, then **1. Check file** and **2. Import class list**.
   The files can be imported in any order. STELA's general education students are SIT and SBAA students; the
   `student department` column gives them the right department whichever file comes first, and the later file finds
   them as students who already have an account (checked: both orders end with the same students, classes and evaluations).

Checked on the sample data: every file is read with no problem rows; 835 students and 30 teachers; 4 classes are
not evaluated (OJT, practicum, field trip, internship); each class gets the UB tool for its type.
