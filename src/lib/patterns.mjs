  if (recurring.length >= 3) {
    const ranked = recurring.sort((a, b) => b.occurrences - a.occurrences);
    if (ranked[0].occurrences > ranked[1].occurrences) {
      return {
        type: "recurring-household",
        questionVersion: AWARENESS_QUESTION_VERSION,
        id: `recurring:${ranked[0].text.length}:${ranked[0].occurrences}`,
        prompt:
          "Which responsibility has needed the most reminders this month?",
        options: ranked.slice(0, 3).map((entry) => ({
          id: entry.text,
          label: entry.text,
        })),
        correctId: ranked[0].text,
      };
    }
    return null;
  }
