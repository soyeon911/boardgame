-- Read-only operational diagnostic (run as database administrator).
SELECT r.code,r.game_type,r.status,r.host_id,jsonb_array_length(r.participants) AS registered_players,
       coalesce(p.active_sessions,0) AS active_sessions,
       coalesce(p.active_players,0) AS active_players,
       CASE WHEN coalesce(p.active_sessions,0)=0 THEN greatest(r.lifecycle_started_at,r.updated_at,p.last_lease_end)+interval '1 hour' END AS cleanup_eligible_at,
       r.updated_at
FROM public.game_rooms r
LEFT JOIN LATERAL (
  SELECT count(*) FILTER(WHERE NOT detached AND lease_until>now()) AS active_sessions,
         count(DISTINCT player_id) FILTER(WHERE NOT detached AND lease_until>now()) AS active_players,
         max(lease_until) AS last_lease_end
  FROM public.room_presence WHERE code=r.code
) p ON true
ORDER BY r.updated_at DESC;
