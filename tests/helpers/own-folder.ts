// Each test file runs in its own process and gets its own folder, so files running side by side
// never delete each other's workspaces.
process.env.WORKSPACES_DIR = `${process.env.WORKSPACES_DIR || "./data/test-workspaces"}/${process.pid}`;
