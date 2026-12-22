// Speaks enough of ClamAV's protocol for the browser tests: VERSION and INSTREAM. Never use it as a scanner.
//   the EICAR test string anywhere in the file   → FOUND
//   SIMULATE-SLOW                                → takes the file and never answers
//   SIMULATE-ERROR                               → answers with an error
import { createServer } from "node:net";

const EICAR = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE", "!$H+H*"].join("");
createServer((socket) => {
  let got = Buffer.alloc(0);
  socket.on("error", () => {});
  socket.on("data", (d) => {
    got = Buffer.concat([got, d]);
    if (got.toString("latin1", 0, 9) === "zVERSION\0") return void socket.end("ClamAV simulator/0/browser tests\0");
    if (got.toString("latin1", 0, 10) !== "zINSTREAM\0") return got.length > 10 ? void socket.end("UNKNOWN COMMAND\0") : undefined;
    const parts = [];
    for (let at = 10; at + 4 <= got.length; ) {
      const size = got.readUInt32BE(at);
      if (!size) {
        const file = Buffer.concat(parts).toString("latin1");
        if (file.includes("SIMULATE-SLOW")) return;
        return void socket.end(file.includes("SIMULATE-ERROR") ? "INSTREAM size limit exceeded. ERROR\0" : file.includes(EICAR) ? "stream: Eicar-Test-Signature FOUND\0" : "stream: OK\0");
      }
      if (at + 4 + size > got.length) return;
      parts.push(got.subarray(at + 4, at + 4 + size));
      at += 4 + size;
    }
  });
}).listen(Number(process.env.CLAMD_PORT ?? 3198), "127.0.0.1");
