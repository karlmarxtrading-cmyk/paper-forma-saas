<?php

namespace App\Http\Controllers;

use App\Services\PremiumEntitlement;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\File;
use Symfony\Component\HttpFoundation\Response;

final class PremiumStudioController extends Controller
{
    public function __construct(private PremiumEntitlement $entitlements) {}

    // Stable across sessions and password resets. This is a local namespace, never an access credential.
    private function storageScope(Request $request): string
    {
        return hash_hmac('sha256', 'studio-local:'.$request->user()->getAuthIdentifier(), config('app.key'));
    }

    public function shell(Request $request): Response
    {
        if (! $this->entitlements->active($request->user())) {
            return redirect()->route('pf.premium');
        }

        $headers = File::json(base_path('bootstrap/studio-shell-headers.json'));

        $shell = File::get(resource_path('views/paperforma/generated/studio.html'));
        $scoped = str_replace('<html ', '<html data-storage-scope="'.$this->storageScope($request).'" ', $shell, $count);
        abort_unless($count === 1, 503);

        return response($scoped, 200, $headers);
    }

    public function status(Request $request): Response
    {
        abort_if($request->user() === null, 401);
        // An expired subscriber may recover their own draft. A different signed-in user may not.
        $status = $this->entitlements->active($request->user()) ? 204 : 403;

        return response()->noContent($status, ['X-Studio-Scope' => $this->storageScope($request)]);
    }
}
