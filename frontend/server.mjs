import express from "express";
import { createRequestHandler } from "@react-router/express";
import * as build from "./build/server/index.js";

const app = express();
app.disable("x-powered-by");
// Nginx is the single ingress hop and overwrites both forwarded headers.
// React Router must construct request.url with the browser's HTTPS origin
// before it validates document action submissions.
app.set("trust proxy", 1);

app.use("/assets", express.static("build/client/assets", {
  immutable: true,
  maxAge: "1y",
}));
app.use(build.publicPath, express.static(build.assetsBuildDirectory));
app.use(express.static("public", { maxAge: "1h" }));
app.use(createRequestHandler({ build, mode: process.env.NODE_ENV }));

const port = Number(process.env.PORT || 3000);
const server = app.listen(port, () => console.log(`Frontend listening on ${port}`));
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => server.close());
}
