<?php

namespace App\Services;

use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class OwnerAuthority
{
    public function lockRegistry(): void
    {
        if (! DB::table('owner_registry')->where('id', 1)->lockForUpdate()->first()) {
            throw new \LogicException('Owner registry unavailable.');
        }
    }

    public function protectUsableOwner(User $current, ?User $next): void
    {
        if (! $current->is_owner || $current->suspended) {
            return;
        }
        if ($next && $next->is_owner && ! $next->suspended
            && (! $next->must_change_password || $current->must_change_password)) {
            return;
        }
        $other = User::query()->where('id', '<>', $current->id)->where('is_owner', true)
            ->where('suspended', false)->where('must_change_password', false)->lockForUpdate()->first(['id']);
        if (! $other) {
            throw ValidationException::withMessages(['owner' => __('Keep at least one active owner with a usable password.')]);
        }
    }

    public function find(string $email, bool $lock = false): ?User
    {
        $query = User::whereRaw('LOWER(email) = ?', [Str::lower($email)])->limit(2);
        $users = ($lock ? $query->lockForUpdate() : $query)->get();
        if ($users->count() > 1) {
            throw ValidationException::withMessages(['email' => 'Conflicting accounts match the normalized email.']);
        }

        return $users->first();
    }

    public function recordReviewerChange(User $actor, User $target, bool $before, bool $after): void
    {
        DB::table('owner_events')->insert([
            'correlation_id' => (string) Str::uuid(), 'target_user_id' => $target->id,
            'actor_user_id' => $actor->id, 'operator' => 'verified-web-owner',
            'environment' => app()->environment(), 'created_at' => now(),
            'action' => $before === $after ? 'admin-noop' : ($after ? 'admin-grant' : 'admin-revoke'),
            'owner_before' => false, 'owner_after' => false, 'admin_before' => $before, 'admin_after' => $after,
        ]);
    }

    public function audit(string $action, string $correlation, ?User $target, ?bool $before, ?bool $after): void
    {
        DB::table('owner_events')->insert([
            'action' => $action, 'correlation_id' => $correlation, 'target_user_id' => $target?->id,
            'environment' => app()->environment(), 'operator' => 'console-unattributed',
            'owner_before' => $before, 'owner_after' => $after, 'created_at' => now(),
        ]);
    }

    public function grant(string $email, string $name, ?int $confirmedId, #[\SensitiveParameter] ?string $hash, string $correlation): string
    {
        return DB::transaction(function () use ($email, $name, $confirmedId, $hash, $correlation) {
            $this->lockRegistry();
            $user = $this->find($email, true);
            $before = (bool) $user?->is_owner;
            if ($user?->suspended) {
                $result = 'suspended';
            } elseif ($before) {
                $result = 'noop';
            } elseif ($user && $user->id === $confirmedId) {
                $user->forceFill(['is_owner' => true])->save();
                $result = 'promoted';
            } elseif (! $user && $confirmedId === null && $hash !== null) {
                $user = new User(['email' => $email, 'name' => $name, 'password' => $hash]);
                $user->forceFill(['is_owner' => true, 'security_stamp' => (string) Str::uuid()])->save();
                $result = 'created';
            } else {
                $result = 'conflict';
            }
            $this->audit($result, $correlation, $user, $before, (bool) $user?->is_owner);

            return $result;
        }, 3);
    }
}
