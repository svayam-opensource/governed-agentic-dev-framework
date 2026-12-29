// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** The sandbox's practice model as a program: the request on stdin, the reply on stdout (gov's `command` provider). */
import * as fs from "node:fs";
import { answer } from "./model.js";

process.stdout.write(`${answer(fs.readFileSync(0, "utf8"))}\n`);
