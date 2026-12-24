const { spawn } = require('node:child_process');
const path = require('node:path');

// Windows PowerShell 5.1 can call the built-in WinRT recognizer. The fixed
// command receives the masked JPEG on stdin, never in argv or a temporary file.
const command = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters().Count -eq 1
} | Select-Object -First 1
function Wait-Result($operation, [type]$resultType) {
    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    $task.GetAwaiter().GetResult()
}
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (!$engine) { exit 2 }
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$memory = [System.IO.MemoryStream]::new($bytes)
$stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($memory)
$decoder = Wait-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Wait-Result ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore)) ([Windows.Graphics.Imaging.SoftwareBitmap])
$result = Wait-Result ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$text = ($result.Lines | ForEach-Object { $_.Text }) -join [Environment]::NewLine
if ($text.Length -gt 12000) { exit 3 }
[Console]::Write($text)
`;

function readPreviewText(data, signal) {
    const unavailable = 'Windows text recognition is unavailable. Check installed OCR languages or try a smaller crop.';
    if (process.platform !== 'win32' || !process.env.SystemRoot) throw new Error(unavailable);
    signal.throwIfAborted();
    const exe = path.win32.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return new Promise((resolve, reject) => {
        const child = spawn(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], {
            stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, signal, timeout: 12000,
        });
        const fail = () => reject(new Error(unavailable));
        child.once('error', fail);
        child.stdin.once('error', fail);
        let text = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', chunk => {
            text += chunk;
            if (text.length > 12000) child.kill();
        });
        child.once('close', code => {
            if (code !== 0 || text.length > 12000 || signal.aborted) return fail();
            if (!text.trim()) return reject(new Error('No text found. Try a clearer crop.'));
            resolve(text.trim());
        });
        child.stdin.end(data, 'ascii');
    });
}

module.exports = { readPreviewText };
