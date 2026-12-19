// Test files run side by side, so each gets its own folder for saved files. Sharing one let a finished
// test file delete another's pictures while they were still in use.
process.env.STORAGE_DIR = `./data/test-files/${process.pid}`;
process.env.OUTPUT_DIR = `./data/test-output/${process.pid}`;

export {};
