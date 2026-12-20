type StudyRecord = {
  id: string;
  hours: number;
  attendance: number;
  quizzes: number;
  score: number;
};

function createStudyRecords(): StudyRecord[] {
  let seed = 5197;

  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }

  return Array.from({ length: 120 }, (_, index) => {
    const guidedStudy = index % 3 === 0;
    const hours = Math.round(random() * 120 + (guidedStudy ? 40 : 0)) / 10;
    const attendance = 70 + Math.floor(random() * 31);
    const quizzes = Math.floor(random() * 12);
    const variation = (random() + random() + random() - 1.5) * 22;
    const rawScore = Math.round(42 + hours * 1.6 + (attendance - 70) * 0.56 + quizzes * 1.1 + variation);

    return {
      id: "ST-" + String(index + 1).padStart(3, "0"),
      hours,
      attendance,
      quizzes,
      score: Math.max(40, Math.min(100, rawScore)),
    };
  });
}

const sampleRows = createStudyRecords().map((record, index) => [
  record.id,
  index % 31 === 0 ? "" : record.hours,
  record.attendance,
  record.quizzes,
  record.score,
  index % 3 === 0 ? "Guided" : "Independent",
].join(","));

export const sampleStudyCsv = [
  "Student ID,Study hours,Attendance,Practice quizzes,Exam score,Study track",
  ...sampleRows,
  sampleRows[0],
].join("\n");
