export default {
  id: "qidian",
  name: "起点中文网",
  capabilities: ["accounts", "books.create", "books.options", "chapters.list",
    "plan", "draft", "publish", "schedule", "report"],
  accountHome: "~/.qidian-publish-cli",
  matchesJob(job) {
    return job.version === 1 && typeof job.hash === "string" &&
      typeof job.account === "string" && typeof job.volume === "string" &&
      Array.isArray(job.chapters);
  },
  async run(argv) {
    const { run } = await import("./cli.js");
    return run(argv);
  },
};
