// Copyright (C) 2021 Toitware ApS. All rights reserved.
// Use of this source code is governed by an MIT-style license that can be
// found in the LICENSE file.

import * as fs from "fs";
import { platform } from "os";
import * as p from "path";
import { ExtensionContext, OutputChannel, RelativePattern, TextDocument, Uri, window as Window, workspace as Workspace, WorkspaceFolder } from "vscode";
import { DocumentFilter, LanguageClient, LanguageClientOptions, ServerOptions, State } from "vscode-languageclient";

interface ToitClient {
  languageClient: LanguageClient;
  // Resolves when the client has stopped, for whatever reason.
  stopped: Promise<void>;
}

/** A language client and the open documents it is responsible for. */
interface ClientEntry {
  // Not set, if the client couldn't be started, or if its server is gone for good.
  client?: ToitClient;
  // The URIs of the open documents.
  documents: Set<string>;
}

// The time after which the user is told that the language server doesn't respond.
const SLOW_START_MS = 10000;

const clients: Map<string, ClientEntry> = new Map();
let _workspaceFolders: Set<string>|undefined;

function workspaceFolders(): Set<string> {
  if (_workspaceFolders === undefined) {
    _workspaceFolders = new Set<string>();
    if (!Workspace.workspaceFolders) {
      return _workspaceFolders;
    }
    Workspace.workspaceFolders.forEach(folder => {
      let str = folder.uri.toString();
      if (str.charAt(str.length - 1) !== "/") {
        str += "/";
      }
      _workspaceFolders?.add(str);
    });
  }
  return _workspaceFolders as Set<string>;
}

function getOuterMostWorkspaceFolder(folder: WorkspaceFolder): WorkspaceFolder {
  let str = folder.uri.toString();
  if (str.charAt(str.length - 1) !== "/") {
    str += "/";
  }
  let index = str.indexOf("/");
  const folders = workspaceFolders();
  while (index !== -1) {
    const sub = str.substring(0, index + 1);
    if (folders.has(sub)) {
      return Workspace.getWorkspaceFolder(Uri.parse(sub))!;
    }
    index = str.indexOf("/", index + 1);
  }
  return folder;
}

function startToitLsp(lspCommand: Array<string>,
    outputChannel: OutputChannel,
    config: ClientConfiguration) : ToitClient {
  const workingDir = config.workingDir;
  const workspaceFolder = config.workspaceFolder;
  const scheme = config.scheme;
  const pattern = config.pattern;
  const lspSettings = Workspace.getConfiguration("toitLanguageServer", workspaceFolder);
  let debugClientToServer = !!lspSettings.get("debug.clientToServer");

  // If the extension is launched in debug mode then the debug server options are used
  // Otherwise the normal ones are used
  let serverOptions: ServerOptions;
  if (debugClientToServer && platform() !== "linux") {
    debugClientToServer = false;
    Window.showInformationMessage("Client-Server debugging is only available on Linux");
  }
  if (debugClientToServer) {
    let command = "";
    for (const arg of lspCommand) {
      command += ' "' + arg + '"';
    }
    const logFile = "/tmp/debug_client_to_server-" + (new Date().toISOString()) + ".log";
    const args = [ "-c", 'tee "' + logFile + '" | ' + command ];

    serverOptions = {
      "command": "/bin/bash",
      "args": args,
      "options": {
        "cwd": workingDir
      }
    };
  } else {
    serverOptions = {
      "command": lspCommand[0],
      "args": lspCommand.slice(1),
      "options": {
        "cwd": workingDir
      }
    };
  }

  // Options of the language client
  const documentFilter: DocumentFilter = {
    "language": "toit",
    "scheme": scheme,
    // The type of the language client only knows strings, but it just hands the
    // filter to VS Code. A string would need escapes for paths with '[' or '{'.
    "pattern": pattern as unknown as string
  };

  const clientOptions: LanguageClientOptions = {
    "diagnosticCollectionName": "toit-lsp-server",
    "outputChannel": outputChannel,
    "documentSelector": [documentFilter]
  };
  if (workspaceFolder) {
    clientOptions.workspaceFolder = workspaceFolder;
  }

  const result = new LanguageClient("toitLanguageServer", "Language Server", serverOptions, clientOptions);
  const stopped = new Promise<void>(resolve => {
    let state = State.Starting;
    result.onDidChangeState(event => {
      state = event.newState;
      if (state !== State.Stopped) return;
      // A client that restarts a crashed server leaves this state immediately.
      setImmediate(() => {
        if (state === State.Stopped) resolve();
      });
    });
  });
  result.start();
  return { "languageClient": result, "stopped": stopped };
}

async function stopToitLsp(client: ToitClient): Promise<void> {
  let isRunning = false;
  // A server can only be shut down after it has been initialized. If it ends before
  // that, then 'onReady' might never complete.
  const ready = client.languageClient.onReady().then(() => {
    isRunning = true;
  }, () => undefined);
  await Promise.race([ ready, client.stopped ]);
  // If the server didn't start, then there is nothing to stop.
  if (isRunning) await client.languageClient.stop();
}

interface ClientConfiguration {
  // Documents with the same key are handled by the same client.
  key: string
  workingDir?: string
  workspaceFolder?: WorkspaceFolder
  scheme: string
  pattern?: RelativePattern
}

export function activateLsp(context: ExtensionContext, lspCommand: Array<string>): void {
  const outputChannel: OutputChannel = Window.createOutputChannel("Toit LSP Server");

  function computeClientConfiguration(uri: Uri): ClientConfiguration {
    if (uri.scheme !== "file") {
      return {
        "key": uri.scheme + ":",
        "workingDir": undefined,
        "workspaceFolder": undefined,
        "scheme": uri.scheme,
        "pattern": undefined
      };
    }
    const folder = Workspace.getWorkspaceFolder(uri);
    if (folder) {
      const outerFolder = getOuterMostWorkspaceFolder(folder);
      const workingDir = outerFolder.uri.fsPath;
      return {
        "key": workingDir + "/**/*",
        "workingDir": workingDir,
        "workspaceFolder": outerFolder,
        "scheme": "file",
        "pattern": new RelativePattern(workingDir, "**/*")
      };
    }
    const directory = p.dirname(uri.fsPath);
    // Clients outside the working-dir only go one level deep.
    const pattern = new RelativePattern(directory, "*");
    let workingDir = directory;
    // Can't use a non-existing directory as working directory.
    while (!fs.existsSync(workingDir) ||
        !fs.statSync(workingDir).isDirectory()) {
      workingDir = p.dirname(workingDir);
    }
    return {
      "key": directory + "/*",
      "workingDir": workingDir,
      "workspaceFolder": undefined,
      "scheme": "file",
      "pattern": pattern
    };
  }

  function addDocument(uri: Uri): void {
    const config = computeClientConfiguration(uri);
    let entry = clients.get(config.key);
    if (!entry) {
      entry = { "documents": new Set() };
      clients.set(config.key, entry);
    }
    entry.documents.add(uri.toString());
    if (!entry.client) startClient(entry, config);
  }

  function startClient(entry: ClientEntry, config: ClientConfiguration): void {
    const client = startToitLsp(lspCommand, outputChannel, config);
    entry.client = client;
    const timer = setTimeout(() => {
      Window.showWarningMessage("The Toit language server is not responding yet. Consult the documentation.");
    }, SLOW_START_MS);
    // Whether the user knows about the state of the server.
    let isReported = false;
    const onReady = () => {
      clearTimeout(timer);
      isReported = true;
    };
    // The language client reports a rejection to the user.
    client.languageClient.onReady().then(onReady, onReady);
    client.stopped.then(() => {
      clearTimeout(timer);
      // Without a client, the next document that is opened tries again.
      if (entry.client === client) entry.client = undefined;
      if (!isReported) {
        Window.showErrorMessage("The Toit language server ended unexpectedly. Consult the documentation.");
      }
    });
  }

  function removeDocument(uri: Uri): void {
    const uriString = uri.toString();
    for (const [ key, entry ] of clients) {
      if (!entry.documents.delete(uriString)) continue;
      if (entry.documents.size === 0) {
        clients.delete(key);
        if (entry.client) {
          stopToitLsp(entry.client).catch(e => outputChannel.appendLine(`Failed to stop the language server: ${e}`));
        }
      }
      return;
    }
  }

  function isHandled(document: TextDocument): boolean {
    // Other schemes are read-only views, like the old version of a file in a diff ("git").
    // The server can't resolve their imports, and would report errors for them.
    return document.languageId === "toit" &&
        (document.uri.scheme === "file" || document.uri.scheme === "untitled");
  }

  function didOpenTextDocument(document: TextDocument): void {
    if (isHandled(document)) addDocument(document.uri);
  }

  function didCloseTextDocument(document: TextDocument): void {
    if (isHandled(document)) removeDocument(document.uri);
  }

  function didChangeWorkspaceFolders(): void {
    _workspaceFolders = undefined;
    // The folder decides which client is responsible for a document.
    for (const document of Workspace.textDocuments) {
      if (!isHandled(document)) continue;
      const newKey = computeClientConfiguration(document.uri).key;
      if (clients.get(newKey)?.documents.has(document.uri.toString())) continue;
      removeDocument(document.uri);
      addDocument(document.uri);
    }
  }

  context.subscriptions.push(
    outputChannel,
    Workspace.onDidOpenTextDocument(didOpenTextDocument),
    Workspace.onDidCloseTextDocument(didCloseTextDocument),
    Workspace.onDidChangeWorkspaceFolders(didChangeWorkspaceFolders));
  Workspace.textDocuments.forEach(didOpenTextDocument);
}

export async function deactivateLsp(): Promise<void> {
  const entries = Array.from(clients.values());
  clients.clear();
  await Promise.allSettled(entries.map(async(entry) => {
    if (entry.client) await stopToitLsp(entry.client);
  }));
}
