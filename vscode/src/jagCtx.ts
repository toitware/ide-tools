// Copyright (C) 2022 Toitware ApS. All rights reserved.
// Use of this source code is governed by an MIT-style license that can be
// found in the LICENSE file.

import * as cp from "child_process";
import { homedir } from "os";
import { promisify } from "util";
import { ProcessExecution, ProcessExecutionOptions, QuickPickItem, Task, TaskExecution, TaskPanelKind, TaskRevealKind, tasks as Tasks, TaskScope, window as Window, workspace as Workspace } from "vscode";
import { preferElement } from "./utils";
const execFile = promisify(cp.execFile);

const TASK_TYPE = "jag";

export class JagContext {
  jagExec: string;
  lastDevice: Device | null = null;
  lastPort: string | null = null;

  constructor(jagExec: string) {
    this.jagExec = jagExec;
  }

  /**
   * Runs Jaguar with the given arguments in a terminal.
   *
   * Jaguar is started without a shell. File names, Wi-Fi names, and so on may thus
   *   contain spaces, quotes and other special characters, on all platforms.
   *
   * If a command with the same id is still running, terminates it first.
   */
  async run(id: string, name: string, args: string[], env: {[key: string]: string} = {}): Promise<void> {
    await this.terminate(id);
    const options: ProcessExecutionOptions = { "env": env };
    // The default is the folder of the workspace. Without one, the task isn't started.
    // Note that a workspace may have an empty list of folders.
    const hasFolder = !!Workspace.workspaceFolders?.length;
    if (!hasFolder) options.cwd = homedir();
    const execution = new ProcessExecution(this.jagExec, args, options);
    const scope = hasFolder ? TaskScope.Workspace : TaskScope.Global;
    const task = new Task({ "type": TASK_TYPE, "id": id }, scope, name, "jag", execution, []);
    task.presentationOptions = {
      "reveal": TaskRevealKind.Always,
      "panel": TaskPanelKind.Dedicated,
      "focus": false,
      "echo": false
    };
    await Tasks.executeTask(task);
  }

  isRunning(id: string): boolean {
    return this.findExecution(id) !== undefined;
  }

  /** Terminates the command with the given id, and waits until it is gone. */
  async terminate(id: string): Promise<void> {
    const execution = this.findExecution(id);
    if (!execution) return;
    await new Promise<void>(resolve => {
      const listener = Tasks.onDidEndTask(event => {
        if (event.execution !== execution) return;
        listener.dispose();
        resolve();
      });
      execution.terminate();
    });
  }

  private findExecution(id: string): TaskExecution | undefined {
    return Tasks.taskExecutions.find(({ task }) => task.definition.type === TASK_TYPE && task.definition.id === id);
  }
}

export interface Device {
  id: string;
  name: string;
  address: string;
  wordSize: number;
}

class DeviceItem implements QuickPickItem {
  device: Device;
  label: string;

  constructor(device: Device) {
    this.device = device;
    this.label = this.device.name;
  }
}


export async function selectDevice(ctx: JagContext): Promise<Device | undefined> {
  const deviceItems = await listDeviceItems(ctx);
  preferLastPicked(ctx, deviceItems);
  const item = await Window.showQuickPick(deviceItems, { "placeHolder": "Pick a device" });
  if (!item) return undefined; // Device selection dismissed.

  ctx.lastDevice = item.device;
  return item.device;
}

function preferLastPicked(ctx: JagContext, devices: DeviceItem[]) {
  const lastDevice = ctx.lastDevice;
  if (!lastDevice) return;

  const i = devices.findIndex(item => item.device.id === lastDevice.id);
  preferElement(i, devices);
}

async function listDeviceItems(ctx: JagContext): Promise<DeviceItem[]> {
  const { stdout } = await jagExecFilePromise(ctx, "scan", "--list", "--output", "json" );
  const jsonResult = JSON.parse(stdout);
  return (jsonResult.devices as Device[]).map(dev => new DeviceItem(dev));
}

export async function selectPort(ctx: JagContext): Promise<string | undefined> {
  const ports = await listPorts(ctx);

  const lastPort = ctx.lastPort;
  if (lastPort) {
    const i = ports.findIndex(port => port === lastPort);
    if (i > 0) preferElement(i, ports);
  }

  const port = await Window.showQuickPick(ports, { "placeHolder": "Pick a port" });
  if (!port) return undefined;

  ctx.lastPort = port;
  return port;
}

async function listPorts(ctx: JagContext): Promise<string[]> {
  const { stdout } = await jagExecFilePromise(ctx, "port", "--list", "--output", "json" );
  const jsonResult = JSON.parse(stdout);
  if (!jsonResult.ports) return [];

  return jsonResult.ports as string[];
}


function jagExecFilePromise(ctx: JagContext, ...args: string[]): Promise<{stdout: string, stderr: string}> {
  return execFile(ctx.jagExec, args);
}
