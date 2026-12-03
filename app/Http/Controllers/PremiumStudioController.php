<?php

namespace App\Http\Controllers;

use App\Services\PremiumEntitlement;
use App\Support\CanonicalOrigins;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Symfony\Component\HttpFoundation\Response;

final class PremiumStudioController extends Controller
{
    public function __construct(private PremiumEntitlement $entitlements) {}

    private function authorizeStudio(Request $request): void
    {
        abort_unless($request->getSchemeAndHttpHost() === (CanonicalOrigins::portal()['origin'] ?? null), 421);
        abort_unless($request->user() !== null, 401);
        abort_unless($this->entitlements->active($request->user()), 403);
    }

    public function launch(Request $request): Response
    {
        $this->authorizeStudio($request);
        $ticket = bin2hex(random_bytes(32));
        DB::table('studio_credentials')->insert([
            'digest' => hash('sha256', $ticket), 'kind' => 'handoff', 'user_id' => $request->user()->id,
            'portal_session' => $request->session()->getId(), 'audience' => $request->getSchemeAndHttpHost(),
            'security_stamp' => $request->user()->security_stamp, 'valid_until' => now('UTC')->addSeconds(30),
        ]);

        return response()->view('paperforma.enter-studio', compact('ticket'), 200, ['Referrer-Policy' => 'same-origin']);
    }

    public function enter(Request $request): Response
    {
        $this->authorizeStudio($request);
        abort_if($request->query->has('ticket') || $request->header('Sec-Fetch-Site') === 'cross-site', 403);
        $origin = $request->header('Origin');
        abort_if($origin !== null && $origin !== $request->getSchemeAndHttpHost(), 403);
        $ticket = $request->validate(['ticket' => ['required', 'string', 'size:64']])['ticket'];
        $used = DB::table('studio_credentials')->where([
            'digest' => hash('sha256', $ticket), 'kind' => 'handoff', 'user_id' => $request->user()->id,
            'portal_session' => $request->session()->getId(), 'audience' => $request->getSchemeAndHttpHost(),
            'security_stamp' => $request->user()->security_stamp,
        ])->where('valid_until', '>', now('UTC'))->delete();
        abort_unless($used === 1, 403);

        return redirect('/workspace/premium#/workspace', 303);
    }

    public function asset(Request $request, string $file = 'index.html'): Response
    {
        $this->authorizeStudio($request);
        $file = $file === '' ? 'index.html' : $file;
        abort_if(in_array($file, ['sw.js', 'offline-inventory.json'], true)
            || $request->header('Service-Worker') === 'script' || $request->header('Sec-Fetch-Dest') === 'serviceworker', 404);
        $root = base_path('studio-source');
        $catalog = require base_path('bootstrap/studio-catalog.php');
        abort_unless(isset($catalog['files'][$file]), 404);
        $pinned = $request->query('release');
        if ($pinned !== null && in_array($file, ['print.html', 'src/render/mermaid-frame.html'], true)) {
            abort_unless($pinned === $catalog['version'], 404);
        }
        $path = $root.'/dist/'.$file;
        abort_unless(realpath($path) === $path && is_file($path), 404);
        $headers = $catalog['files'][$file]['headers'];
        $headers['Cache-Control'] = 'private, no-store, no-transform';
        $headers['CDN-Cache-Control'] = 'no-store';
        unset($headers['Service-Worker-Allowed']);
        if ($file === 'index.html') {
            $html = str_replace('<section data-offline-panel></section>', '<section data-online-access><p lang="id">Studio Premium dibuka saat terhubung. Simpan salinan .pfproj di perangkat Anda.</p><p lang="en">Open Premium Studio online. Keep a .pfproj backup on your device.</p></section>', File::get($path));
            $html = str_replace('</head>', '<link rel="stylesheet" href="/portal/studio-access.css"><script defer src="/portal/interaction-guard-v2.js"></script><script defer src="/portal/paid-session.js"></script></head>', $html);

            return response($html, 200, $headers);
        }

        if ($request->isMethod('HEAD')) {
            // Keep HEAD on the application response path so the edge receives the private cache policy.
            $headers['Content-Length'] = (string) File::size($path);
            $response = response('', 200, $headers);
            $response->setLastModified(new \DateTimeImmutable('@'.File::lastModified($path)));

            return $response;
        }

        return response()->file($path, $headers);
    }

    public function status(Request $request): Response
    {
        $this->authorizeStudio($request);

        return response()->noContent();
    }
}
