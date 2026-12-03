<?php

namespace App\Services;

use App\Support\CanonicalOrigins;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class StudioAccess
{
    public function requested(): bool
    {
        return (app()->environment('testing') && config('studio.fixture_enabled') === true)
            || (app()->environment('staging') && config('studio.staging_enabled') === true)
            || (app()->isProduction() && config('studio.production_approved') === true);
    }

    public function enabled(): bool
    {
        $portal = CanonicalOrigins::parse(config('app.url'));
        $studio = CanonicalOrigins::studio();

        return $this->requested() && $portal && $studio
            && $portal['host'] !== $studio['host']
            && $studio['origin'] === config('studio.origin')
            && config('session.driver') === 'database'
            && config('session.table') === 'sessions'
            && (config('session.connection') ?? config('database.default')) === config('database.default')
            && config('session.secure') === true
            && config('session.http_only') === true
            && in_array(config('session.domain'), [null, ''], true)
            && config('session.path') === '/'
            && in_array(config('session.same_site'), ['lax', 'strict'], true)
            && is_int(config('session.lifetime')) && config('session.lifetime') > 0;
    }

    public function issue(Request $request): string
    {
        abort_unless($this->enabled(), 503);
        $user = $request->user();
        abort_unless($user && $user->hasVerifiedEmail() && ! $user->suspended, 403);
        abort_unless(DB::table('premium_access')->where('user_id', $user->id)
            ->where('starts_at', '<=', now('UTC'))->where('expires_at', '>', now('UTC'))->exists(), 403);

        return $this->store('ticket', $user->id, $request->session()->getId(), 30, $request->session()->get('security_stamp'));
    }

    private function store(string $kind, int $user, string $session, int $seconds, ?string $stamp): string
    {
        $token = bin2hex(random_bytes(32));
        DB::table('studio_credentials')->insert([
            'security_stamp' => $stamp, 'digest' => hash('sha256', $token), 'kind' => $kind, 'user_id' => $user,
            'portal_session' => $session, 'audience' => config('studio.origin'),
            'valid_until' => now('UTC')->addSeconds($seconds),
        ]);

        return $token;
    }

    private function credential(string $kind, string $token): Builder
    {
        abort_unless(preg_match('/^[a-f0-9]{64}$/D', $token) === 1, 403);

        return DB::table('studio_credentials as c')
            ->join('sessions as s', function ($join) {
                $join->on('s.id', '=', 'c.portal_session')->on('s.user_id', '=', 'c.user_id');
            })->join('users as u', 'u.id', '=', 'c.user_id')
            ->join('premium_access as p', 'p.user_id', '=', 'c.user_id')
            ->where(function ($query) {
                $query->whereColumn('c.security_stamp', 'u.security_stamp')
                    ->orWhere(fn ($old) => $old->whereNull('c.security_stamp')->whereNull('u.security_stamp'));
            })
            ->where('c.digest', hash('sha256', $token))->where('c.kind', $kind)
            ->where('c.audience', config('studio.origin'))->where('c.valid_until', '>', now('UTC'))
            ->where('s.last_activity', '>', now()->getTimestamp() - 60 * config('session.lifetime'))
            ->whereNotNull('u.email_verified_at')->where('u.suspended', false)
            ->where('p.starts_at', '<=', now('UTC'))->where('p.expires_at', '>', now('UTC'))->select('c.*');
    }

    public function exchange(string $token): string
    {
        return DB::transaction(function () use ($token) {
            $credential = $this->credential('ticket', $token)->lockForUpdate()->first();
            abort_unless($credential !== null, 403);
            DB::table('studio_credentials')->where('digest', $credential->digest)->delete();

            return $this->store('session', $credential->user_id, $credential->portal_session, 60 * config('session.lifetime'), $credential->security_stamp);
        }, 3);
    }

    public function authorizeAsset(string $token): void
    {
        abort_unless($this->credential('session', $token)->exists(), 403);
    }
}
