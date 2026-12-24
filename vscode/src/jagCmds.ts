// Copyright (C) 2021 Toitware ApS. All rights reserved.
// Use of this source code is governed by an MIT-style license that can be
// found in the LICENSE file.

import * as p from "path";
import { InputBoxOptions, window as Window } from "vscode";
import { JagContext, selectDevice, selectPort } from "./jagCtx";
import { getExecuteFilePath, promptForWiFiInfo } from "./utils";


function flashId(port: string): string {
  return `flash ${port}`;
}

function monitorId(port: string): string {
  return `monitor ${port}`;
}

async function executeJagWatch(ctx: JagContext) {
  try {
    const filePath = await getExecuteFilePath(".toit", {
      "canSelectMany": false,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      "filters": {"Toit": ["toit"]},
      "title": "Select Toit-file to watch"
    });

    if (!filePath) return;

    const device = await selectDevice(ctx);
    if (!device) return;

    await ctx.run(`watch ${device.id} ${filePath}`, `watch ${p.basename(filePath)}`,
      [ "watch", filePath, "--device", device.id ]);
  } catch (e: unknown) {
    const errorMessage = (e instanceof Error) ? e.message : String(e);
    return Window.showErrorMessage(`Unable to watch: ${errorMessage}`);
  }
}

async function executeJagRun(ctx: JagContext) {
  try {
    const filePath = await getExecuteFilePath(".toit", {
      "canSelectMany": false,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      "filters": {"Toit": ["toit"]},
      "title": "Select Toit-file to run"
    });

    if (!filePath) return;

    const device = await selectDevice(ctx);
    if (!device) return;

    await ctx.run("run", "run", [ "run", filePath, "--device", device.id ]);
  } catch (e: unknown) {
    const errorMessage = (e instanceof Error) ? e.message : String(e);
    return Window.showErrorMessage(`Unable to run: ${errorMessage}`);
  }
}

async function executeJagMonitor(ctx: JagContext) {
  try {
    const port = await selectPort(ctx);
    if (!port) return;

    if (ctx.isRunning(flashId(port))) {
      Window.showErrorMessage(`Unable to monitor: Jaguar is still flashing ${port}.`);
      return;
    }
    await ctx.run(monitorId(port), `monitor ${port}`, [ "monitor", "--port", port ]);
  } catch (e: unknown) {
    const errorMessage = (e instanceof Error) ? e.message : String(e);
    return Window.showErrorMessage(`Unable to monitor: ${errorMessage}`);
  }
}

async function executeJagScan(ctx: JagContext) {
  try {
    await ctx.run("scan", "scan", ["scan"]);
  } catch (e: unknown) {
    const errorMessage = (e instanceof Error) ? e.message : String(e);
    return Window.showErrorMessage(`Unable to scan: ${errorMessage}`);
  }
}

async function executeJagFlash(ctx: JagContext) {
  try {
    const wifiInfo = await promptForWiFiInfo();

    if (!wifiInfo) return;

    const namePromptOptions: InputBoxOptions = {
      "prompt": "Enter device name (optional)"
    };
    const name = await Window.showInputBox(namePromptOptions);

    const port = await selectPort(ctx);
    if (!port) return;

    if (ctx.isRunning(flashId(port))) {
      Window.showErrorMessage(`Unable to flash: Jaguar is still flashing ${port}.`);
      return;
    }
    // Only one program can use the port.
    await ctx.terminate(monitorId(port));

    const args = [ "flash", "--port", port ];
    if (name) args.push("--name", name);
    // Not as arguments: VS Code shows them in the terminal if the command fails.
    /* eslint-disable @typescript-eslint/naming-convention */
    const env = {
      "JAG_WIFI_SSID": wifiInfo.ssid,
      "JAG_WIFI_PASSWORD": wifiInfo.password
    };
    /* eslint-enable @typescript-eslint/naming-convention */
    await ctx.run(flashId(port), `flash ${port}`, args, env);
  } catch (e: unknown) {
    const errorMessage = (e instanceof Error) ? e.message : String(e);
    return Window.showErrorMessage(`Unable to flash: ${errorMessage}`);
  }
}

export function createJagWatchCommand(ctx: JagContext): () => void {
  return () => {
    executeJagWatch(ctx);
  };
}

export function createJagRunCommand(ctx: JagContext): () => void {
  return () => {
    executeJagRun(ctx);
  };
}

export function createJagMonitorCommand(ctx: JagContext): () => void {
  return () => {
    executeJagMonitor(ctx);
  };
}

export function createJagScanCommand(ctx: JagContext): () => void {
  return () => {
    executeJagScan(ctx);
  };
}

export function createJagFlashCommand(ctx: JagContext): () => void {
  return () => {
    executeJagFlash(ctx);
  };
}
