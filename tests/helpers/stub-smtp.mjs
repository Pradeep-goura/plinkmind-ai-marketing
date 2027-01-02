// A tiny mail server for tests: accepts the login user/stub-mail-pass and keeps what was sent.
import { createServer } from "node:net";

export async function startStubSmtp(port = 0) {
  const mails = [];
  const good = Buffer.from("\0sender@example.test\0stub-mail-pass").toString("base64");
  const server = createServer((socket) => {
    let data = null;
    let buffer = "";
    const say = (s) => socket.write(`${s}\r\n`);
    socket.on("error", () => {});
    say("220 stub");
    socket.on("data", (chunk) => {
      buffer += chunk;
      for (let i; (i = buffer.indexOf("\r\n")) >= 0; ) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        if (data !== null) {
          if (line === ".") {
            mails.push(data);
            data = null;
            say("250 kept");
          } else data += `${line}\n`;
        } else if (/^EHLO/i.test(line)) say("250-stub\r\n250 AUTH PLAIN");
        else if (/^AUTH PLAIN/i.test(line)) say(line.slice(11) === good ? "235 ok" : "535 wrong login");
        else if (/^DATA/i.test(line)) {
          data = "";
          say("354 go");
        } else if (/^QUIT/i.test(line)) {
          say("221 bye");
          socket.end();
        } else say("250 ok");
      }
    });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return { mails, port: server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}
