CREATE OR REPLACE FUNCTION settled_day(d documents) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN line.total - credit.amount = coalesce(paid.amount, 0) AND paid.unbooked IS NOT TRUE
    THEN greatest(d.document_date, paid.last, credit.last) END
  FROM (SELECT sum(gross) AS total FROM document_lines
    WHERE tenant_id = d.tenant_id AND document_id = d.id) line,
  (SELECT coalesce(sum(x.gross) FILTER (WHERE r.day IS NULL), 0) AS amount, max(greatest(q.posting_date, r.day)) AS last
    FROM credit_notes n
    JOIN credit_lines x ON x.tenant_id = n.tenant_id AND x.credit_id = n.id
    JOIN postings q ON q.tenant_id = n.tenant_id AND q.id = n.posting_id AND q.state NOT IN ('refused', 'conflicted')
    LEFT JOIN LATERAL (SELECT min(u.posting_date) AS day FROM postings u
      WHERE u.tenant_id = q.tenant_id AND u.reverses_posting_id = q.id AND u.state = 'booked') r ON true
    WHERE n.tenant_id = d.tenant_id AND n.document_id = d.id) credit,
  (SELECT sum(amount) FILTER (WHERE undone IS NULL) AS amount,
      bool_or(NOT booked) FILTER (WHERE undone IS NULL) AS unbooked, max(greatest(day, undone)) AS last
    FROM (SELECT own.*, (SELECT min(r.posting_date) FROM postings r WHERE r.tenant_id = d.tenant_id
        AND r.reverses_posting_id = own.posting AND r.state = 'booked') AS undone
      FROM (
        SELECT a.amount, p.id AS posting, p.posting_date AS day, p.state <> 'conflicted' AS booked FROM allocations a
          JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id
          JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
          WHERE a.tenant_id = d.tenant_id AND a.document_id = d.id AND p.state <> 'refused'
        UNION ALL
        SELECT i.amount, p.id, i.paid_on, p.state NOT IN ('refused', 'conflicted') FROM invoice_payments i
          JOIN postings p ON p.tenant_id = i.tenant_id AND p.id = i.posting_id
          WHERE i.tenant_id = d.tenant_id AND i.document_id = d.id AND payment_not_refused(i)
      ) own) each) paid
$$;
