<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Notifications\OrderReviewed;
use App\Services\PaymentReviewAuthorization;
use App\Services\SettlementIdentity;
use Carbon\CarbonImmutable;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class PaperFormaController extends Controller
{
    private function access(int $id): ?\stdClass
    {
        return DB::table('premium_access')->where('user_id', $id)->first();
    }

    private function active(User $user, ?\stdClass $access): bool
    {
        $now = now('UTC')->toDateTimeString();

        return ! $user->suspended && $access && $access->starts_at <= $now && $now < $access->expires_at;
    }

    public function account(Request $r): View
    {
        $user = $r->user();

        $access = $this->access($user->id);

        return view('paperforma.account', [
            'access' => $access,
            'active' => $this->active($user, $access),
            'orders' => DB::table('payment_orders')->where('user_id', $user->id)->latest()->paginate(20),
        ]);
    }

    public function premium(Request $request): View
    {
        $order = DB::table('payment_orders')->where('user_id', $request->user()->id)->latest()->orderByDesc('id')->first();

        return view('paperforma.upgrade', compact('order'));
    }

    public function create(Request $r): RedirectResponse
    {
        $terms = config('paperforma.terms');
        abort_unless(config('paperforma.checkout_enabled') === true && is_string($terms) && trim($terms) !== '', 503);
        abort_if(app()->isProduction() && (config('paperforma.business_approved') !== true || blank(config('paperforma.fee_policy')) || in_array(config('paperforma.policy_version'), [null, '', 'review'], true)), 503);
        $methods = config('paperforma.methods');
        $data = $r->validate(['method' => ['required', Rule::in(array_keys($methods))], 'request_key' => 'required|uuid']);
        $status = $r->routeIs('pf.request') ? 'PENDING_REVIEW' : 'CREATED';
        $id = DB::transaction(function () use ($r, $data, $methods, $terms, $status) {
            $user = DB::table('users')->where('id', $r->user()->id)->lockForUpdate()->first();
            abort_if($user->suspended, 403);
            $old = DB::table('payment_orders')->where(['user_id' => $user->id, 'request_key' => $data['request_key']])->first();
            if ($old) {
                abort_unless($old->method === $data['method'], 409);

                return $old->id;
            }
            if ($status === 'PENDING_REVIEW') {
                $pending = DB::table('payment_orders')->where('user_id', $user->id)->where('method', $data['method'])
                    ->where('status', 'PENDING_REVIEW')->latest()->first();
                if ($pending) {
                    return $pending->id;
                }
            }
            $snapshot = $methods[$data['method']] + ['plan' => 'paperforma-premium-370', 'version' => 2, 'days' => 370, 'policy_version' => config('paperforma.policy_version'), 'fee_policy' => config('paperforma.fee_policy'), 'issued_at_utc' => now('UTC')->toIso8601String(), 'amount_scale' => 2, 'terms' => $terms];
            $id = (string) Str::uuid();
            DB::table('payment_orders')->insert($data + ['id' => $id, 'user_id' => $user->id, 'snapshot' => json_encode($snapshot, JSON_THROW_ON_ERROR),
                'status' => $status, 'created_at' => now(), 'updated_at' => now(), 'instruction_expires_at' => now()->addDay()]);
            $this->event($id, $user->id, null, $status);

            return $id;
        }, 3);

        return redirect()->route('pf.order', $id);
    }

    private function event(string $id, int $actor, ?string $previous, string $status, ?string $reason = null): void
    {
        DB::table('payment_events')->insert(['order_id' => $id, 'actor_id' => $actor, 'previous' => $previous,
            'status' => $status, 'reason' => $reason, 'created_at' => now()]);
    }

    private function owned(Request $r, string $id): Builder
    {
        return DB::table('payment_orders')->where(['id' => $id, 'user_id' => $r->user()->id]);
    }

    public function show(Request $r, string $id): View
    {
        return view('paperforma.order', ['order' => $this->owned($r, $id)->firstOrFail()]);
    }

    public function claim(Request $r, string $id): RedirectResponse
    {
        $claim = $r->validate(['transfer_date' => 'required|date_format:Y-m-d', 'sender' => 'required|string|max:100', 'reference' => 'nullable|string|max:128']);
        DB::transaction(function () use ($r, $id, $claim) {
            $o = $this->owned($r, $id)->lockForUpdate()->firstOrFail();
            if ($o->status === 'PENDING_REVIEW' && json_decode($o->claim, true) == $claim) {
                return;
            }
            abort_unless(in_array($o->status, ['CREATED', 'NEEDS_CLARIFICATION'], true), 409);
            DB::table('payment_orders')->where('id', $id)->update(['claim' => json_encode($claim), 'status' => 'PENDING_REVIEW', 'updated_at' => now()]);
            $this->event($id, $r->user()->id, $o->status, 'PENDING_REVIEW');
        }, 3);

        return redirect()->route('pf.order', $id);
    }

    public function users(Request $r): View
    {
        $filter = $r->validate(['email' => 'nullable|string|max:254', 'sort' => 'nullable|in:newest,oldest,name', 'role' => 'nullable|in:user,admin,owner', 'status' => 'nullable|in:active,suspended', 'tier' => 'nullable|in:premium,free']);
        $email = $filter['email'] ?? null;
        $users = DB::table('users')->leftJoin('premium_access', 'users.id', '=', 'premium_access.user_id')
            ->select('users.id', 'users.email', 'users.name', 'users.suspended', 'users.role', 'users.account_status', 'premium_access.expires_at')
            ->when(($filter['tier'] ?? null) === 'premium', fn ($q) => $q->where('users.suspended', false)->where('starts_at', '<=', now('UTC'))->where('expires_at', '>', now('UTC')))
            ->when(($filter['tier'] ?? null) === 'free', fn ($q) => $q->where(fn ($w) => $w->whereNull('expires_at')->orWhere('starts_at', '>', now('UTC'))->orWhere('expires_at', '<=', now('UTC'))->orWhere('users.suspended', true)))
            ->addSelect(['session_count' => DB::table('sessions')->selectRaw('count(*)')->whereColumn('sessions.user_id', 'users.id'),
                'order_count' => DB::table('payment_orders')->selectRaw('count(*)')->whereColumn('payment_orders.user_id', 'users.id')])
            ->when($filter['role'] ?? null, fn ($q, $role) => $q->where('role', $role))
            ->when($filter['status'] ?? null, fn ($q, $status) => $q->where('account_status', $status))
            ->when($email, fn ($q) => $q->where(fn ($w) => $w->whereLike('users.email', '%'.$email.'%')->orWhereLike('users.name', '%'.$email.'%')))->when(($filter['sort'] ?? '') === 'name', fn ($q) => $q->orderBy('users.name'))
            ->orderBy('users.id', ($filter['sort'] ?? 'newest') === 'newest' ? 'desc' : 'asc')->paginate(20);

        return view('paperforma.users', compact('users'));
    }

    public function admin(Request $r): View
    {
        $filter = $r->validate(['status' => 'sometimes|in:all,PENDING_REVIEW,CREATED,APPROVED,REJECTED,NEEDS_CLARIFICATION',
            'q' => 'nullable|string|max:254', 'sort' => 'sometimes|in:newest,oldest']);
        $status = $filter['status'] ?? 'PENDING_REVIEW';
        $orders = DB::table('payment_orders as o')->leftJoin('users as u', 'u.id', '=', 'o.user_id')
            ->select('o.*', 'u.email')->when($status !== 'all', fn ($q) => $q->where('o.status', $status))
            ->when($filter['q'] ?? null, fn ($q, $search) => $q->where(fn ($clause) => $clause
                ->whereLike('u.email', '%'.$search.'%')->orWhereLike('o.id', '%'.$search.'%')))
            ->orderBy('o.created_at', ($filter['sort'] ?? 'newest') === 'newest' ? 'desc' : 'asc')
            ->orderBy('o.id')->paginate(15)->withQueryString();

        return view('paperforma.admin', [
            'orders' => $orders,
            'settlements' => app(SettlementIdentity::class),
        ]);
    }

    public function review(Request $r, string $id): RedirectResponse
    {
        abort_unless(config('paperforma.review_enabled') === true, 503,
            'Pemeriksaan pembayaran sedang dijeda. Klaim dan riwayat tetap tersedia.');
        $settlements = app(SettlementIdentity::class);
        $data = $r->validate(['status' => ['required', Rule::in(['APPROVED', 'NEEDS_CLARIFICATION', 'REJECTED'])],
            'reason' => 'nullable|required_unless:status,APPROVED|string|max:500',
            'bank_verified' => 'exclude_unless:status,APPROVED|required|accepted',
            'credited_amount' => ['nullable', 'required_if:status,APPROVED', 'regex:/^\d{1,10}(?:\.\d{1,2})?$/D'],
            'credited_currency' => 'nullable|required_if:status,APPROVED|in:NZD,IDR',
            'credited_date' => 'nullable|date_format:Y-m-d|before_or_equal:today',
            'statement_ref' => 'nullable|required_if:status,APPROVED|string|max:128',
            'settlement_account' => ['nullable', 'required_if:status,APPROVED', 'string', Rule::in(array_keys($settlements->accounts()))],
        ], [
            'bank_verified.required' => __('Confirm the bank statement match before approving.'),
            'bank_verified.accepted' => __('Confirm the bank statement match before approving.'),
            'statement_ref.required_if' => __('Enter the reference shown on the bank statement.'),
            'reason.required_unless' => __('Enter a reason for rejection or clarification.'),
        ]);
        if ($data['status'] === 'APPROVED' && blank($data['reason'] ?? null)) {
            $data['reason'] = __('Bank statement checked. The receiving account, amount and currency match.');
        }
        $actorId = (int) $r->user()->id;
        $ownerId = (int) DB::table('payment_orders')->where('id', $id)->firstOrFail()->user_id;
        abort_if($ownerId === $actorId, 403, __('staff.own_request'));
        $reference = $data['status'] === 'APPROVED' ? $settlements->reference($data['statement_ref']) : null;

        DB::transaction(function () use ($r, $id, $data, $ownerId, $actorId, $settlements, $reference) {
            // All approval transactions take user locks in the same numeric order.
            // This is the authorization linearization point: a revocation committed
            // before the actor lock is observed; later revocations wait for this review.
            $users = [];
            $userIds = [$actorId, $ownerId];
            sort($userIds, SORT_NUMERIC);
            foreach ($userIds as $userId) {
                $users[$userId] = User::query()->whereKey($userId)->lockForUpdate()->firstOrFail();
            }
            app(PaymentReviewAuthorization::class)->assertReview($r, $users[$actorId]);
            abort_unless(config('paperforma.review_enabled') === true, 503);

            $query = DB::table('payment_orders')->where('id', $id);
            $owner = $users[$ownerId];
            $o = (clone $query)->lockForUpdate()->firstOrFail();
            abort_unless((int) $o->user_id === $ownerId, 409);
            $snapshot = json_decode($o->snapshot, true, 512, JSON_THROW_ON_ERROR);
            $account = null;
            $referenceHash = null;
            if ($data['status'] === 'APPROVED') {
                $account = $settlements->accountForSnapshot($snapshot);
                $parts = explode('.', $data['credited_amount']);
                $minor = (int) $parts[0] * 100 + (int) str_pad($parts[1] ?? '', 2, '0');
                abort_unless($minor === ($snapshot['amount'] ?? null) && $data['credited_currency'] === $snapshot['currency'], 409,
                    __('The amount or currency differs from the payment instructions.'));
                $claim = json_decode($o->claim ?? '{}', true);
                abort_if(isset($data['credited_date'], $claim['transfer_date']) && $claim['transfer_date'] !== $data['credited_date'], 409);
                abort_unless($account === $data['settlement_account'], 409,
                    __('The receiving account differs from the payment instructions. Request clarification.'));
                $referenceHash = $settlements->referenceHash($reference);
            }
            if ($o->status === 'APPROVED' && $data['status'] === 'APPROVED') {
                abort_unless(DB::table('access_grants')->where([
                    'order_id' => $id, 'settlement_account' => $account, 'statement_ref_hash' => $referenceHash,
                ])->exists(), 409);

                return;
            }
            abort_unless($o->status === 'PENDING_REVIEW', 409);
            if ($data['status'] === 'APPROVED') {
                if (strcasecmp($reference, $id) === 0) {
                    throw ValidationException::withMessages(['statement_ref' => __('Use the real reference from the bank statement, not the order number.')]);
                }
                abort_if($owner->suspended, 409);
                $now = CarbonImmutable::now('UTC')->startOfSecond();
                $projection = DB::table('premium_access')->where('user_id', $ownerId);
                $access = (clone $projection)->lockForUpdate()->first();
                $renew = $access && $access->expires_at > $now->toDateTimeString();
                $base = $renew ? CarbonImmutable::parse($access->expires_at, 'UTC') : $now;
                $end = $base->addDays($settlements->premiumDays($snapshot));
                try {
                    DB::table('access_grants')->insert(['order_id' => $id, 'method' => $o->method, 'statement_ref' => $reference,
                        'settlement_account' => $account, 'statement_ref_hash' => $referenceHash,
                        'approved_at' => $now, 'period_start' => $base, 'period_end' => $end]);
                } catch (UniqueConstraintViolationException $duplicate) {
                    abort(409, __('This statement reference or order has already been used.'));
                }
                $period = ['starts_at' => $renew ? $access->starts_at : $now, 'expires_at' => $end];
                if ($access) {
                    $projection->update($period);
                } else {
                    DB::table('premium_access')->insert(['user_id' => $ownerId] + $period);
                }
            }
            $query->update(['status' => $data['status'], 'review_note' => $data['reason'], 'updated_at' => now()]);
            $auditReason = $data['reason'];
            if ($data['status'] === 'APPROVED') {
                $auditReason .= ' | Bank statement verified by reviewer · '.$data['credited_amount'].' '.$data['credited_currency'];
                if (isset($data['credited_date'])) {
                    $auditReason .= ' · credited date: '.$data['credited_date'];
                }
            }
            $this->event($id, $actorId, $o->status, $data['status'], $auditReason);
            $queue = config('queue.connections.database');
            abort_unless($queue['driver'] === 'database' &&
                ($queue['connection'] ?? config('database.default')) === config('database.default'), 503);
            $notification = (new OrderReviewed($id, $data['status']))
                ->onConnection('database')->beforeCommit();
            $owner->notify($notification);
        }, 3);

        return redirect()->route('filament.staff.resources.payments.index')->with('payment_reviewed', $reference === null
            ? __('Review decision saved.')
            : __('Payment approved. Bank reference: :reference', ['reference' => $reference]));
    }
}
