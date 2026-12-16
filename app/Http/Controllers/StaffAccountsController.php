<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Notifications\AccountDecision;
use App\Services\OwnerAuthority;
use App\Services\PaymentReviewAuthorization;
use App\Services\PremiumEntitlement;
use Carbon\CarbonImmutable;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\Response;

final class StaffAccountsController extends Controller
{
    public function __construct(private OwnerAuthority $owners, private PaymentReviewAuthorization $staff, private PremiumEntitlement $premium) {}

    private function actor(Request $request): User
    {
        $this->owners->lockRegistry();
        $actor = User::lockForUpdate()->findOrFail($request->user()->id);
        $this->staff->assertReview($request, $actor);

        return $actor;
    }

    /** @param array<string,mixed> $changes */
    private function audit(User $actor, User $target, string $action, string $reason, array $changes): int
    {
        return DB::table('account_actions')->insertGetId(['actor_id' => $actor->id, 'target_id' => $target->id,
            'action' => $action, 'reason' => $reason, 'changes' => json_encode($changes, JSON_THROW_ON_ERROR), 'created_at' => now('UTC')]);
    }

    private function invalidate(User $target): void
    {
        $target->revokeAuthentication();
        DB::table('sessions')->where('user_id', $target->id)->delete();
        DB::table('studio_credentials')->where('user_id', $target->id)->delete();
        $target->invalidatePasswordResetTokens();
    }

    private function secretResponse(Request $request, string $secret): Response
    {
        // A POST response only. Never flash credentials to the database-backed session or request logs.
        return response()->view('paperforma.temporary-secret', ['secret' => $secret, 'filters' => $request->collect('filters')->only(['email', 'role', 'status', 'tier', 'sort', 'page', 'lang'])->filter(fn ($value) => is_string($value))->all()], 200, ['Cache-Control' => 'private, no-store']);
    }

    public function create(Request $request): Response
    {
        $data = $request->validate(['email' => 'required|email|max:254', 'name' => 'required|string|max:150',
            'role' => ['nullable', Rule::in(['user', 'admin', 'owner'])], 'reason' => 'required|string|max:500']);
        $role = $data['role'] ?? 'user';
        $secret = Str::password(28);
        try {
            DB::transaction(function () use ($request, $data, $role, $secret) {
                $actor = $this->actor($request);
                abort_unless($role === 'user' || $actor->is_owner, 403);
                $email = Str::lower(trim($data['email']));
                if ($this->owners->find($email, true)) {
                    throw ValidationException::withMessages(['email' => __('Email is already registered.')]);
                }
                $target = new User(['name' => $data['name'], 'email' => $email, 'password' => $secret]);
                $target->forceFill(['payment_admin' => $role === 'admin', 'is_owner' => $role === 'owner',
                    'must_change_password' => true, 'security_stamp' => (string) Str::uuid()])->save();
                $this->audit($actor, $target, 'create', $data['reason'], ['role' => $role]);
            }, 3);
        } catch (UniqueConstraintViolationException) {
            throw ValidationException::withMessages(['email' => __('Email is already registered.')]);
        }

        return $this->secretResponse($request, $secret);
    }

    public function changeOwnPassword(Request $request): Response
    {
        $data = $request->validate(['current_password' => 'required|current_password:web',
            'password' => ['required', 'confirmed', 'different:current_password', Password::min(12)]]);
        $target = $request->user();
        abort_unless($target->must_change_password, 409);
        $target->forceFill(['must_change_password' => false, 'password' => $data['password']])->save();
        Auth::guard('web')->logoutCurrentDevice();
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return redirect('/login');
    }

    public function apply(Request $request, int $target, string $operation): Response
    {
        $data = $request->validate(['reason' => 'required|string|max:500', 'confirm' => 'accepted',
            'email_confirmation' => [Rule::requiredIf($operation === 'delete'), 'nullable', 'email'],
            'role' => [Rule::requiredIf($operation === 'role'), 'nullable', Rule::in(['user', 'admin', 'owner'])],
            'request_key' => [Rule::requiredIf($operation === 'compensate'), 'nullable', 'uuid']]);
        $secret = $operation === 'reset' ? Str::password(28) : null;
        DB::transaction(function () use ($request, $target, $operation, $data, $secret) {
            $actor = $this->actor($request);
            $person = User::lockForUpdate()->findOrFail($target);
            abort_if($person->is($actor) && ! ($actor->is_owner && $operation === 'compensate'), 403);
            abort_unless($actor->is_owner || ($person->role === 'user' && ! in_array($operation, ['role', 'compensate', 'revoke'], true)), 403);
            $reason = $data['reason'];
            if ($operation === 'delete') {
                abort_unless(hash_equals($person->email, $data['email_confirmation']), 422);
                $this->deleteAccount($actor, $person, $reason);

                return;
            }
            if ($operation === 'compensate') {
                abort_if($person->suspended, 409);
                $known = DB::table('compensation_grants')->where('request_key', $data['request_key'])->first();
                if ($known) {
                    abort_unless((int) $known->user_id === $person->id, 409);

                    return;
                }
                $at = now('UTC')->startOfSecond();
                $old = DB::table('premium_access')->where('user_id', $person->id)->first();
                $renew = $old && $old->expires_at > $at->toDateTimeString();
                $start = $renew ? CarbonImmutable::parse($old->expires_at, 'UTC') : $at;
                $end = $start->copy()->addDays(370);
                $id = $this->audit($actor, $person, $operation, $reason, ['starts_at' => $start->toDateTimeString(), 'expires_at' => $end->toDateTimeString()]);
                DB::table('compensation_grants')->insert(['user_id' => $person->id, 'action_id' => $id, 'request_key' => $data['request_key'], 'starts_at' => $start, 'expires_at' => $end]);
                DB::table('premium_access')->updateOrInsert(['user_id' => $person->id], ['starts_at' => $renew ? $old->starts_at : $at, 'expires_at' => $end]);

                return;
            }
            $changes = [];
            switch ($operation) {
                case 'reset':
                    $person->forceFill(['password' => $secret, 'must_change_password' => true])->save();
                    break;
                case 'role':
                    if ($person->role === $data['role']) {
                        return;
                    }
                    $changes = ['from' => $person->role, 'to' => $data['role']];
                    $person->forceFill(['payment_admin' => $data['role'] === 'admin', 'is_owner' => $data['role'] === 'owner'])->save();
                    if ($changes['from'] !== 'owner' && $changes['to'] !== 'owner') {
                        $this->owners->recordReviewerChange($actor, $person, $changes['from'] === 'admin', $changes['to'] === 'admin');
                    }
                    break;
                case 'suspend':
                case 'unsuspend':
                    $suspend = $operation === 'suspend';
                    if ($person->suspended === $suspend) {
                        return;
                    }
                    $changes = ['from' => $person->account_status, 'to' => $suspend ? 'suspended' : 'active', 'effective_tier' => 'free',
                        'revoked_grants' => $this->premium->revoke($person)];
                    $person->forceFill(['suspended' => $suspend])->save();
                    break;
                case 'revoke':
                    $changes = ['effective_tier' => 'free', 'revoked_grants' => $this->premium->revoke($person)];
                    break;
                default: abort(404);
            }
            $this->invalidate($person);
            $this->audit($actor, $person, $operation, $reason, $changes);
            if (in_array($operation, ['suspend', 'unsuspend', 'revoke'], true)) {
                $person->notify((new AccountDecision($operation))->onConnection('database')->beforeCommit());
            }
        }, 3);

        return $secret !== null ? $this->secretResponse($request, $secret) : redirect()->route('filament.staff.resources.users.index', $request->collect('filters')->only(['email', 'role', 'status', 'tier', 'sort', 'page', 'lang'])->filter(fn ($value) => is_string($value))->all())->with(
            'staff_status', $operation === 'compensate' ? __('staff.manual_saved') : __('Decision recorded.')
        );
    }

    private function deleteAccount(User $actor, User $person, string $reason): void
    {
        $this->owners->protectUsableOwner($person, null);
        $this->invalidate($person);
        $revoked = $this->premium->revoke($person);
        $this->audit($actor, $person, 'delete', $reason, ['role' => $person->role, 'revoked_grants' => $revoked]);
        $reference = (string) Str::uuid();
        DB::table('payment_orders')->where('user_id', $person->id)->update(['user_id' => null, 'retained_subject' => $reference, 'claim' => null]);
        DB::table('payment_events')->where('actor_id', $person->id)->update(['actor_id' => null, 'retained_actor' => $reference]);
        DB::table('compensation_grants')->where('user_id', $person->id)->update(['user_id' => null, 'retained_subject' => $reference]);
        foreach (['target', 'actor'] as $part) {
            DB::table('account_actions')->where($part.'_id', $person->id)->update([$part.'_id' => null, 'retained_'.$part => $reference]);
            DB::table('owner_events')->where($part.'_user_id', $person->id)->update([$part.'_user_id' => null, 'retained_'.$part => $reference]);
        }
        $person->passkeys()->delete();
        $person->delete();
    }
}
