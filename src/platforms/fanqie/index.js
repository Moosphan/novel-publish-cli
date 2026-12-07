export default {
  id: "fanqie",
  name: "番茄小说",
  capabilities: ["accounts", "books.create", "books.update", "books.options", "chapters.list",
    "chapters.diff", "drafts.update", "plan", "draft", "publish", "schedule", "report", "resolve"],
  accountHome: "~/.fanqie-publish-cli",
  matchesJob(job) {
    return job.version === 1 && typeof job.fingerprint === "string" &&
      typeof job.origin === "string" && Array.isArray(job.chapters);
  },
  async run(argv) {
    const { run } = await import("./cli.js");
    return run(argv);
  },
};
