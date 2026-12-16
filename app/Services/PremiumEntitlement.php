<?php

namespace App\Services;

use App\Models\User;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

final class PremiumEntitlement
{
    public function active(?User $user): bool
    {
        if (! $user || $user->suspended || $user->must_change_password) {
            return false;
        }

        return $this->activeUsers()->where('users.id', $user->id)->exists();
    }

    public function activeUsers(): Builder
    {
        $now = now('UTC');

        return DB::table('premium_access')->join('users', 'users.id', '=', 'premium_access.user_id')
            ->where('users.suspended', false)->where('users.must_change_password', false)
            ->where('starts_at', '<=', $now)->where('expires_at', '>', $now)
            ->select('premium_access.user_id');
    }

    /**
     * The caller holds the target user row lock inside its transaction.
     *
     * @return array{paid:array<int,mixed>,compensation:array<int,mixed>}
     */
    public function revoke(User $target): array
    {
        $at = now('UTC');
        $orders = DB::table('payment_orders')->select('id')->where('user_id', $target->id);
        $paid = DB::table('access_grants')->whereIn('order_id', $orders)
            ->whereNull('revoked_at')->where('period_end', '>', $at);
        $other = DB::table('compensation_grants')->where('user_id', $target->id)
            ->whereNull('revoked_at')->where('expires_at', '>', $at);
        $affected = ['paid' => $paid->pluck('order_id')->all(), 'compensation' => $other->pluck('id')->all()];
        $paid->update(['revoked_at' => $at]);
        $other->update(['revoked_at' => $at]);
        DB::table('premium_access')->where('user_id', $target->id)->delete();

        return $affected;
    }
}
