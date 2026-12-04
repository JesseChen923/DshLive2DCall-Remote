param(
  [Parameter(Mandatory=$true)][string]$Path,
  [string]$Culture = 'zh-CN'
)
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Speech
  $culture = [System.Globalization.CultureInfo]::GetCultureInfo($Culture)
  $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($culture)
  $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
  $engine.SetInputToWaveFile($Path)
  $result = $engine.Recognize([TimeSpan]::FromSeconds(20))
  if ($null -eq $result) {
    @{ ok = $false; error = 'no-speech' } | ConvertTo-Json -Compress
  } else {
    @{ ok = $true; text = $result.Text; confidence = [math]::Round($result.Confidence, 3) } | ConvertTo-Json -Compress
  }
} catch {
  @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
} finally {
  if ($engine) { $engine.Dispose() }
}
