<?php

declare(strict_types=1);

// CLI-only staging fixture. It never displays message bodies or account links.
if (PHP_SAPI !== 'cli') {
    exit(1);
}

use Illuminate\Contracts\Console\Kernel;
use Illuminate\Mail\Mailable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;

require dirname(__DIR__, 2).'/vendor/autoload.php';
$app = require dirname(__DIR__, 2).'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

function fail(string $reason): never
{
    fwrite(STDERR, json_encode(['ok' => false, 'reason' => $reason], JSON_THROW_ON_ERROR).PHP_EOL);
    exit(1);
}

/** @param array<string, mixed> $value */
function output(array $value): void
{
    echo json_encode($value, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES).PHP_EOL;
}

function guard(): void
{
    if (! app()->environment('staging')) {
        fail('This synthetic mail fixture requires APP_ENV=staging.');
    }
    if (config('mail.default') !== 'smtp'
        || config('mail.mailers.smtp.host') !== '127.0.0.1'
        || (int) config('mail.mailers.smtp.port') !== 1025
        || config('mail.mailers.smtp.scheme') !== 'smtp'
        || filled(config('mail.mailers.smtp.url'))
        || filled(config('mail.mailers.smtp.username'))
        || filled(config('mail.mailers.smtp.password'))
        || config('mail.from.address') !== 'sandbox@paperforma.invalid') {
        fail('SMTP must use the documented loopback-only staging settings.');
    }
}

function runtimeDirectory(): string
{
    return sys_get_temp_dir().'/paperforma-mailpit-'.substr(hash('sha256', base_path()), 0, 12);
}

/** @return array<string, mixed> */
function api(string $path): array
{
    $credentials = json_decode((string) file_get_contents(runtimeDirectory().'/api.json'), true, flags: JSON_THROW_ON_ERROR);
    if (! is_array($credentials) || ! is_string($credentials['password'] ?? null)) {
        fail('Private Mailpit API credentials are unavailable.');
    }
    $request = curl_init('http://127.0.0.1:8025'.$path);
    curl_setopt_array($request, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_USERPWD => 'staging:'.$credentials['password'],
        CURLOPT_HTTPAUTH => CURLAUTH_BASIC,
        CURLOPT_CONNECTTIMEOUT => 2,
        CURLOPT_TIMEOUT => 5,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_PROXY => '',
        CURLOPT_PROTOCOLS => CURLPROTO_HTTP,
    ]);
    $body = curl_exec($request);
    $status = curl_getinfo($request, CURLINFO_RESPONSE_CODE);
    if (! is_string($body) || $status !== 200) {
        fail('Local Mailpit API is not ready or authentication failed.');
    }
    $decoded = json_decode($body, true, flags: JSON_THROW_ON_ERROR);
    if (! is_array($decoded)) {
        fail('Unexpected local Mailpit API response.');
    }

    return $decoded;
}

try {
    guard();
    $mode = $argv[1] ?? '';
    if ($mode === 'serve') {
        if (! function_exists('pcntl_exec') || ! function_exists('posix_geteuid')) {
            fail('The staging launcher requires pcntl and posix.');
        }
        $binary = base_path('tools/bin/mailpit');
        if (! is_executable($binary)) {
            fail('Run the pinned build-time Mailpit installer first.');
        }
        umask(0077);
        $directory = runtimeDirectory();
        if (is_link($directory) || (file_exists($directory) && ! is_dir($directory))) {
            fail('Unsafe staging runtime directory.');
        }
        if (! is_dir($directory) && ! mkdir($directory, 0700)) {
            fail('Unable to create private staging runtime directory.');
        }
        if (fileowner($directory) !== posix_geteuid() || (fileperms($directory) & 0077) !== 0) {
            fail('Staging runtime directory ownership or permissions are unsafe.');
        }
        $password = bin2hex(random_bytes(24));
        foreach (['api.json', 'auth.txt'] as $filename) {
            if (is_link($directory.'/'.$filename)) {
                fail('Unsafe staging credential path.');
            }
        }
        file_put_contents($directory.'/api.json', json_encode(['password' => $password], JSON_THROW_ON_ERROR), LOCK_EX);
        file_put_contents($directory.'/auth.txt', 'staging:'.password_hash($password, PASSWORD_BCRYPT).PHP_EOL, LOCK_EX);
        chmod($directory.'/api.json', 0600);
        chmod($directory.'/auth.txt', 0600);
        // Replace PHP with Mailpit. The supervisor observes the actual receiver.
        // Only these environment variables survive: no relay/forward/webhook settings.
        pcntl_exec($binary, [
            '--smtp', '127.0.0.1:1025', '--listen', '127.0.0.1:8025',
            '--allowed-hosts', '127.0.0.1,localhost', '--ui-auth-file', $directory.'/auth.txt',
            '--smtp-allowed-recipients', '^[A-Za-z0-9._+\-]+@paperforma[.]invalid$',
            '--smtp-max-recipients', '5', '--smtp-disable-rdns',
            '--max', '20', '--max-age', '1h', '--max-message-size', '1',
            '--compression', '0', '--disable-http-compression',
            '--disable-version-check', '--block-remote-css-and-fonts', '--quiet',
        ], ['PATH' => '/usr/bin:/bin', 'HOME' => $directory, 'TMPDIR' => $directory,
            'GOMAXPROCS' => '1', 'GOMEMLIMIT' => '32MiB']);
        fail('Unable to execute the pinned Mailpit binary.');
    }

    if (config('queue.default') !== 'database'
        || config('queue.connections.database.queue') !== 'default') {
        fail('The probe requires the existing database/default queue.');
    }
    if ($mode === 'enqueue') {
        $probe = bin2hex(random_bytes(16));
        $mail = (new Mailable)
            ->from('sandbox@paperforma.invalid', 'PaperForma synthetic staging')
            ->to('probe+'.$probe.'@paperforma.invalid')
            ->subject('PaperForma synthetic SMTP probe '.$probe)
            ->html('<p>PaperForma synthetic SMTP probe '.$probe.'</p>');
        // The guarded application defaults select database/default. Keeping the
        // framework Mailable avoids a probe-only serialized class on the worker.
        $jobId = Mail::mailer('smtp')->queue($mail);
        output(['ok' => true, 'probe_id' => $probe, 'job_id' => (string) $jobId,
            'scope' => 'queued only; receipt requires inspect']);
        exit(0);
    }
    if ($mode === 'inspect') {
        $probe = $argv[2] ?? '';
        $jobId = $argv[3] ?? '';
        if (! preg_match('/^[a-f0-9]{32}$/D', $probe) || ! preg_match('/^[1-9][0-9]*$/D', $jobId)) {
            fail('Usage: inspect <32-character probe ID> <numeric job ID>.');
        }
        $subject = 'PaperForma synthetic SMTP probe '.$probe;
        $listing = api('/api/v1/search?query='.rawurlencode('subject:"'.$subject.'"').'&limit=100');
        $matches = array_values(array_filter($listing['messages'] ?? [],
            static fn (array $message): bool => ($message['Subject'] ?? null) === $subject));
        $valid = 0;
        $digests = [];
        foreach ($matches as $message) {
            $detail = api('/api/v1/message/'.rawurlencode($message['ID']));
            $to = $detail['To'] ?? [];
            $html = $detail['HTML'] ?? '';
            $expectedTo = 'probe+'.$probe.'@paperforma.invalid';
            if (count($to) === 1 && ($to[0]['Address'] ?? '') === $expectedTo
                && is_string($html) && str_contains($html, $probe)) {
                $valid++;
                $digests[] = hash('sha256', $html);
            }
        }
        $queueConnection = config('queue.connections.database.connection');
        $queueTable = config('queue.connections.database.table', 'jobs');
        $pending = DB::connection($queueConnection)->table($queueTable)->where('id', $jobId)->exists();
        $failed = DB::connection(config('queue.failed.database'))
            ->table(config('queue.failed.table', 'failed_jobs'))
            ->where('payload', 'like', '%'.$probe.'%')->count();
        $ok = $valid >= 1 && ! $pending && $failed === 0;
        output(['ok' => $ok, 'probe_id' => $probe, 'job_id' => $jobId,
            'matching_receipts' => count($matches), 'validated_receipts' => $valid,
            'content_sha256' => $digests, 'job_pending' => $pending,
            'matching_failed_jobs' => $failed, 'scope' => 'synthetic database queue to local SMTP receipt']);
        exit($ok ? 0 : 2);
    }
    fail('Usage: php tools/staging/mailpit.php serve|enqueue|inspect <probe ID> <job ID>.');
} catch (Throwable) {
    // Cloud command transcripts must not receive SQL, DSNs, secrets or mail bodies.
    fail('Staging mail operation failed; no sensitive exception data was printed.');
}
