<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\OwnerAuthority;
use App\Services\PaymentReviewAuthorization;
use Illuminate\Contracts\View\View;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;

class AdministrationController extends Controller
{
    public function dashboard(): View
    {
        $now = now('UTC');

        return view('paperforma.management', ['page' => 'Dashboard', 'counts' => [
            __('Users') => User::count(), __('Active') => User::where('suspended', false)->count(), __('Suspended') => User::where('suspended', true)->count(),
            __('Active Premium') => DB::table('premium_access')->join('users', 'users.id', '=', 'premium_access.user_id')
                ->where('users.suspended', false)->where('starts_at', '<=', $now)->where('expires_at', '>', $now)->count(),
            __('Awaiting review') => DB::table('payment_orders')->where('status', 'PENDING_REVIEW')->count(),
        ]]);
    }

    public function audit(): View
    {
        return view('paperforma.management', ['page' => 'Admin audit',
            'actions' => DB::table('account_actions')->latest('id')->paginate(25, ['*'], 'accounts'),
            'events' => DB::table('payment_events')->latest('id')->paginate(25)]);
    }

    public function entitlements(): View
    {
        return view('paperforma.management', ['page' => 'Entitlement history',
            'compensations' => DB::table('compensation_grants')->latest('id')->paginate(25, ['*'], 'compensations'),
            'grants' => DB::table('access_grants as g')->join('payment_orders as o', 'o.id', '=', 'g.order_id')
                ->select('o.user_id', 'g.order_id', 'g.period_start', 'g.period_end', 'g.revoked_at', 'o.retained_subject')->orderByDesc('g.approved_at')
                ->orderBy('g.order_id')->paginate(25)]);
    }

    public function decisions(): View
    {
        return view('paperforma.management', ['page' => 'Owner decisions',
            'decisions' => DB::table('owner_events')->latest('id')->paginate(25)]);
    }

    public function changePaymentAdmin(Request $request, OwnerAuthority $authority, PaymentReviewAuthorization $auth): RedirectResponse
    {
        $data = $request->validate(['user_id' => 'required|integer|min:1', 'permission' => 'required|in:grant,revoke', 'confirm' => 'accepted', 'reason' => 'required|string|max:500']);
        DB::transaction(function () use ($request, $data, $authority, $auth) {
            $authority->lockRegistry();
            $actor = User::query()->lockForUpdate()->findOrFail($request->user()->id);
            Gate::forUser($actor)->authorize('owner-decisions');
            $auth->assertReview($request, $actor);
            $target = User::query()->lockForUpdate()->whereKey($data['user_id'])->firstOrFail();
            abort_if($target->is_owner || $target->suspended || $actor->is($target), 403);
            $before = (bool) $target->payment_admin;
            $after = $data['permission'] === 'grant';
            if ($before !== $after) {
                $target->forceFill(['payment_admin' => $after])->save();
                DB::table('sessions')->where('user_id', $target->id)->delete();
                DB::table('studio_credentials')->where('user_id', $target->id)->delete();
                DB::table('account_actions')->insert(['actor_id' => $actor->id, 'target_id' => $target->id, 'action' => 'role',
                    'reason' => $data['reason'], 'changes' => json_encode(['from' => $before ? 'admin' : 'user', 'to' => $after ? 'admin' : 'user']), 'created_at' => now('UTC')]);

            }
            DB::table('owner_events')->insert([
                'correlation_id' => (string) Str::uuid(), 'target_user_id' => $target->id,
                'actor_user_id' => $actor->id, 'operator' => 'verified-web-owner',
                'environment' => app()->environment(), 'created_at' => now(),
                'action' => $before === $after ? 'admin-noop' : 'admin-'.$data['permission'],
                'owner_before' => false, 'owner_after' => false, 'admin_before' => $before, 'admin_after' => $after,
            ]);
        }, 3);

        return redirect()->route('filament.staff.decisions')->with('decision_status', __('Decision recorded.'));
    }
}
