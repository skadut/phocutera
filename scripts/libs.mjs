// Copies the AI libraries that ship with the app out of node_modules. The two onnxruntime.dll are different versions, so each engine has its own folder.
import { cpSync, rmSync } from 'node:fs';
const to = 'resources/windows-amd64', from = { vision: ['node_modules/onnxruntime-node/bin/napi-v6/win32/x64', ['onnxruntime.dll', 'DirectML.dll']], speech: ['node_modules/sherpa-onnx-win-x64', ['onnxruntime.dll', 'sherpa-onnx-c-api.dll']] };
rmSync(to, { recursive: true, force: true });
for (const [kind, [dir, files]] of Object.entries(from)) for (const f of files) cpSync(`${dir}/${f}`, `${to}/${kind}/${f}`);
