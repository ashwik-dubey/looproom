export type LegalTab = 'privacy' | 'terms' | 'dmca' | 'cookies';

interface LegalModalProps {
  activeTab: LegalTab;
  onChangeTab: (tab: LegalTab) => void;
  onClose: () => void;
}

export function LegalModal({ activeTab, onChangeTab, onClose }: LegalModalProps) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card legal-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title-row">
          <h2>Legal & Compliance (US & India)</h2>
          <button type="button" className="hw-btn small" onClick={onClose}>
            CLOSE
          </button>
        </div>

        <div className="mode-tabs" style={{ flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`hw-btn small ${activeTab === 'privacy' ? 'play-active' : ''}`}
            onClick={() => onChangeTab('privacy')}
          >
            PRIVACY POLICY
          </button>
          <button
            type="button"
            className={`hw-btn small ${activeTab === 'terms' ? 'play-active' : ''}`}
            onClick={() => onChangeTab('terms')}
          >
            TERMS OF SERVICE
          </button>
          <button
            type="button"
            className={`hw-btn small ${activeTab === 'dmca' ? 'play-active' : ''}`}
            onClick={() => onChangeTab('dmca')}
          >
            DMCA & GRIEVANCE
          </button>
          <button
            type="button"
            className={`hw-btn small ${activeTab === 'cookies' ? 'play-active' : ''}`}
            onClick={() => onChangeTab('cookies')}
          >
            COOKIES & ADA
          </button>
        </div>

        <div className="legal-body">
          {activeTab === 'privacy' && (
            <>
              <h3>Privacy Policy (US & India DPDP Act, 2023)</h3>
              <p>
                <strong>1. Data We Collect:</strong> When you create an account, we store your
                chosen username, a salted cryptographic hash (scrypt) of your password, and an
                essential <code>HttpOnly</code> session cookie (<code>lr_session</code>). If you
                publish beats to the Gallery or donate via Ko-fi, we store your published beat data
                and Ko-fi transaction display details (donor name, amount, currency, optional
                message).
              </p>
              <p>
                <strong>2. Purpose & Consent (DPDP Act, 2023):</strong> Your data is used strictly
                to authenticate your account, sync collaborative rooms, display the Beat Gallery,
                and unlock Supporter perks. Consent is collected explicitly at sign-up without
                pre-checked boxes.
              </p>
              <p>
                <strong>3. Withdrawal of Consent & Right to Erasure:</strong> You may delete your
                account and all beats you published at any time by clicking your{' '}
                <code>@username</code> in the top bar and selecting <strong>Delete Account</strong>.
                Upon deletion, your user record, active sessions, and published beats are
                permanently erased.
              </p>
              <p>
                <strong>4. Children&apos;s Privacy (US COPPA & India DPDP):</strong> LoopRoom is
                not directed to children under 13 (US). Under India&apos;s DPDP Act, users under 18
                require verifiable parental consent, and we do not conduct behavioral tracking or
                targeted advertising directed at minors.
              </p>
              <p>
                <strong>5. US State Privacy Rights (CCPA/CPRA):</strong> We do not sell personal
                information. You may request access or deletion via the in-app{' '}
                <strong>Delete Account</strong> control or by contacting{' '}
                <code>[support@yourdomain.com]</code>.
              </p>
            </>
          )}

          {activeTab === 'terms' && (
            <>
              <h3>Terms of Service (US & India IT Rules, 2021)</h3>
              <p>
                <strong>1. Acceptable Use & Prohibited Content (IT Rules, 2021):</strong> You agree
                not to host, upload, publish, or share any beat titles, usernames, or content that
                is unlawful, defamatory, obscene, harassing, invasive of privacy, or infringes
                third-party copyright, trademark, or intellectual property rights.
              </p>
              <p>
                <strong>2. User-Generated Content:</strong> Beats you draw or sequence in LoopRoom
                belong to you. By publishing a beat to the public Gallery, you grant LoopRoom a
                non-exclusive license to host, stream, and allow other users to remix it inside
                LoopRoom.
              </p>
              <p>
                <strong>3. Donations & Supporters:</strong> Ko-fi donations are voluntary support
                contributions and are processed by Ko-fi under their terms. Supporter perks
                (ad-free mode and hardware themes) are tied to your account.
              </p>
              <p>
                <strong>4. Disclaimer & Limitation of Liability:</strong> LoopRoom is provided
                &quot;AS IS&quot; without warranties of any kind. We are not liable for data loss
                or service interruptions.
              </p>
            </>
          )}

          {activeTab === 'dmca' && (
            <>
              <h3>DMCA Takedown & India IT Rules Grievance Officer</h3>
              <p>
                <strong>US DMCA Safe Harbor Notice:</strong> If you believe a published beat or
                username infringes your copyright, send a written DMCA notice identifying the
                copyrighted work, the infringing beat URL/slug, and your contact information. We
                respond promptly to valid takedown requests.
              </p>
              <p>
                <strong>India IT (Intermediary Guidelines) Rules, 2021 — Grievance Officer:</strong>
              </p>
              <p>
                Name: <code>[Your Full Name / Grievance Officer]</code>
                <br />
                Email: <code>[grievance@yourdomain.com]</code>
                <br />
                Address: <code>[Your City, State, Country]</code>
                <br />
                Acknowledgment within 24 hours; resolution within 15 days of receipt.
              </p>
            </>
          )}

          {activeTab === 'cookies' && (
            <>
              <h3>Cookies & Accessibility Statement (ADA / WCAG 2.1)</h3>
              <p>
                <strong>1. Essential Cookies:</strong> <code>lr_session</code> is an{' '}
                <code>HttpOnly; SameSite=Lax</code> cookie strictly required to keep you signed in.
              </p>
              <p>
                <strong>2. Optional Ad / Analytics Cookies:</strong> Non-essential advertising
                scripts (when enabled on a public domain) only load if you choose{' '}
                <strong>Accept All</strong> on the cookie banner. Supporters see zero ads.
              </p>
              <p>
                <strong>3. Accessibility (ADA / Section 508):</strong> LoopRoom supports keyboard
                shortcuts (Spacebar, Ctrl+Z, Tab navigation), ARIA labels, and high-contrast
                themes. Report accessibility barriers to <code>[support@yourdomain.com]</code>.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
