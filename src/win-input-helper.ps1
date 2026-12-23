Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class WinInput {
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);

    [DllImport("user32.dll")]
    public static extern int GetSystemMetrics(int nIndex);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    public const uint MOUSEEVENTF_WHEEL = 0x0800;
}
"@

Add-Type -AssemblyName System.Windows.Forms
[void][WinInput]::SetProcessDPIAware()

$screenW = [WinInput]::GetSystemMetrics(0)
$screenH = [WinInput]::GetSystemMetrics(1)

function Send-Reply($obj) {
    $json = $obj | ConvertTo-Json -Compress -Depth 4
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
}

Send-Reply @{ ok = $true; ready = $true; width = $screenW; height = $screenH }

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $line = $line.Trim()
    if ($line.Length -eq 0) { continue }

    $id = $null
    try {
        $cmd = $line | ConvertFrom-Json
        $id = $cmd.id
        $action = $cmd.action

        switch ($action) {
            "get_cursor" {
                $pt = New-Object WinInput+POINT
                [void][WinInput]::GetCursorPos([ref]$pt)
                Send-Reply @{ id = $id; ok = $true; x = $pt.X; y = $pt.Y }
            }
            "move" {
                $x = [int][Math]::Round([double]$cmd.x)
                $y = [int][Math]::Round([double]$cmd.y)
                [void][WinInput]::SetCursorPos($x, $y)
                Send-Reply @{ id = $id; ok = $true; x = $x; y = $y }
            }
            "click" {
                $x = [int][Math]::Round([double]$cmd.x)
                $y = [int][Math]::Round([double]$cmd.y)
                $btn = if ($cmd.button) { $cmd.button } else { "left" }
                [void][WinInput]::SetCursorPos($x, $y)
                Start-Sleep -Milliseconds 16
                if ($btn -eq "right") {
                    [WinInput]::mouse_event([WinInput]::MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, [UIntPtr]::Zero)
                    Start-Sleep -Milliseconds 12
                    [WinInput]::mouse_event([WinInput]::MOUSEEVENTF_RIGHTUP, 0, 0, 0, [UIntPtr]::Zero)
                } elseif ($btn -eq "middle") {
                    [WinInput]::mouse_event([WinInput]::MOUSEEVENTF_MIDDLEDOWN, 0, 0, 0, [UIntPtr]::Zero)
                    Start-Sleep -Milliseconds 12
                    [WinInput]::mouse_event([WinInput]::MOUSEEVENTF_MIDDLEUP, 0, 0, 0, [UIntPtr]::Zero)
                } else {
                    [WinInput]::mouse_event([WinInput]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
                    Start-Sleep -Milliseconds 12
                    [WinInput]::mouse_event([WinInput]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
                }
                Send-Reply @{ id = $id; ok = $true; x = $x; y = $y; button = $btn }
            }
            "double_click" {
                $x = [int][Math]::Round([double]$cmd.x)
                $y = [int][Math]::Round([double]$cmd.y)
                [void][WinInput]::SetCursorPos($x, $y)
                Start-Sleep -Milliseconds 30
                [WinInput]::mouse_event([WinInput]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
                [WinInput]::mouse_event([WinInput]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
                Start-Sleep -Milliseconds 60
                [WinInput]::mouse_event([WinInput]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
                [WinInput]::mouse_event([WinInput]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
                Send-Reply @{ id = $id; ok = $true; x = $x; y = $y }
            }
            "drag" {
                $x1 = [int][Math]::Round([double]$cmd.x1)
                $y1 = [int][Math]::Round([double]$cmd.y1)
                $x2 = [int][Math]::Round([double]$cmd.x2)
                $y2 = [int][Math]::Round([double]$cmd.y2)
                $steps = 16
                [void][WinInput]::SetCursorPos($x1, $y1)
                Start-Sleep -Milliseconds 30
                [WinInput]::mouse_event([WinInput]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
                for ($i = 1; $i -le $steps; $i++) {
                    $cx = [int][Math]::Round($x1 + ($x2 - $x1) * ($i / $steps))
                    $cy = [int][Math]::Round($y1 + ($y2 - $y1) * ($i / $steps))
                    [void][WinInput]::SetCursorPos($cx, $cy)
                    Start-Sleep -Milliseconds 12
                }
                [WinInput]::mouse_event([WinInput]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
                Send-Reply @{ id = $id; ok = $true }
            }
            "scroll" {
                if ($null -ne $cmd.x -and $null -ne $cmd.y) {
                    $x = [int][Math]::Round([double]$cmd.x)
                    $y = [int][Math]::Round([double]$cmd.y)
                    [void][WinInput]::SetCursorPos($x, $y)
                }
                $delta = [int]$cmd.delta
                [WinInput]::mouse_event([WinInput]::MOUSEEVENTF_WHEEL, 0, 0, $delta, [UIntPtr]::Zero)
                Send-Reply @{ id = $id; ok = $true; delta = $delta }
            }
            "type" {
                $text = [string]$cmd.text
                $escaped = $text -replace '([+^%~(){}\[\]])', '{$1}'
                [System.Windows.Forms.SendKeys]::SendWait($escaped)
                Send-Reply @{ id = $id; ok = $true }
            }
            "hotkey" {
                $keys = [string]$cmd.keys
                [System.Windows.Forms.SendKeys]::SendWait($keys)
                Send-Reply @{ id = $id; ok = $true }
            }
            "open_app" {
                $target = [string]$cmd.target
                Start-Process -FilePath $target
                Send-Reply @{ id = $id; ok = $true; target = $target }
            }
            "screen_size" {
                $w = [WinInput]::GetSystemMetrics(0)
                $h = [WinInput]::GetSystemMetrics(1)
                Send-Reply @{ id = $id; ok = $true; width = $w; height = $h }
            }
            default {
                Send-Reply @{ id = $id; ok = $false; error = "Unknown action: $action" }
            }
        }
    } catch {
        Send-Reply @{ id = $id; ok = $false; error = $_.Exception.Message }
    }
}
