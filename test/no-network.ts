// Runs in every test worker: the tests never use a real API key and never reach the network.
for (const name of Object.keys(process.env)) if (name.startsWith("ANTHROPIC_")) delete process.env[name];

globalThis.fetch = () => Promise.reject(new Error("tests must not use the network"));
