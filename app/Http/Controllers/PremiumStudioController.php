<?php

namespace App\Http\Controllers;

use App\Services\PremiumEntitlement;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\File;
use Symfony\Component\HttpFoundation\Response;

final class PremiumStudioController extends Controller
{
    public function __construct(private PremiumEntitlement $entitlements) {}

    public function shell(Request $request): Response
    {
        if (! $this->entitlements->active($request->user())) {
            return redirect()->route('pf.premium');
        }

        $headers = File::json(base_path('bootstrap/studio-shell-headers.json'));

        return response(File::get(resource_path('views/paperforma/generated/studio.html')), 200, $headers);
    }

    public function status(Request $request): Response
    {
        abort_if($request->user() === null, 401);
        abort_unless($this->entitlements->active($request->user()), 403);

        return response()->noContent();
    }
}
