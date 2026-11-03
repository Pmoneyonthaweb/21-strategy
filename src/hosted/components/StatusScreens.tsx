import { authStore, useAuth } from '../authStore';
import { navigate } from '../router';
import { InstagramLink } from './LoginScreen';

export function ExpiredScreen({ status }: { status: 'expired' | 'pending_activation' | 'disabled' }) {
  const auth = useAuth();
  const siteName = auth.site?.name ?? '52 Private';
  const title = status === 'expired' ? 'Your access has expired.' : status === 'disabled' ? 'This account is suspended.' : 'This account is not active yet.';
  const text = status === 'expired' ? 'DM us on Instagram to renew.' : status === 'disabled' ? 'DM us on Instagram if you think this is a mistake.' : 'Your access starts when the owner activates it. DM us on Instagram if you are waiting.';
  return (
    <div className="sp-center">
      <div className="sp-card sp-expired">
        <h1 className="sp-logo">{siteName}</h1>
        <h2>{title}</h2>
        <p>{text}</p>
        <InstagramLink className="btn btn--primary sp-wide" />
        <div className="sp-row">
          {status !== 'disabled' && (
            <button type="button" className="btn" onClick={() => navigate('history')}>
              View history
            </button>
          )}
          <button type="button" className="btn" onClick={() => void authStore.logout()}>
            Sign out
          </button>
        </div>
        <p className="sp-muted">Your saved games are kept. Signed in as {auth.me?.account.username}.</p>
      </div>
    </div>
  );
}

export function PrivacyPage({ onBack }: { onBack: () => void }) {
  const auth = useAuth();
  const days = auth.site?.loginIpRetentionDays ?? 30;
  const siteName = auth.site?.name ?? '52 Private';
  return (
    <div className="page">
      <div className="lab sp-doc">
        <div className="lab__head">
          <button type="button" className="btn btn--sm" onClick={onBack}>
            ← Back
          </button>
          <h2>Privacy</h2>
        </div>
        <section className="lab__card">
          <h3>What {siteName} records</h3>
          <ul className="sp-list">
            <li>
              <b>Your account</b>: a username, an internal account id and your plan. No e-mail address or phone number is collected; the account is created by hand after you contact us.
            </li>
            <li>
              <b>Logins and sessions</b>: when you sign in, the server records the time, the network address it saw the request come from, the session id and a coarse browser/device label (for example “Chrome · Android · phone”). Network addresses are removed automatically after {days} days; the login time and device label are kept. The address is what the hosting proxy reports, never anything the app reads from your device, and it is not a precise location.
            </li>
            <li>
              <b>Connection status</b>: while the app is open it sends a small heartbeat about every half minute saying that a tab is open, whether it is in the foreground and which screen it shows. The owner can see connection status. The public player lobby shows connected members by a separate public alias, plus any games and denominations they explicitly mark as Playing. You can choose a public nickname; your private login name is not published automatically. Playing entries expire when their updates stop. These are browser hints and self-reported selections, not proof of activity in another app or a guarantee about matchmaking.
            </li>
            <li>
              <b>Game history</b>: the cards you enter, the recommendations and the results are saved to your account so they survive reloads, new devices and renewals. Only you and the owner can read them. Expired accounts keep their history.
            </li>
          </ul>
        </section>
        <section className="lab__card">
          <h3>Who can see it</h3>
          <p>
            The owner of {siteName} can see account status, login records, connection status and your saved games through a protected dashboard. Other visitors can see only your public lobby alias, current online status, and the games and denominations you publish there. They cannot see your private account records, login details, network addresses or saved game history. The site stores data with its hosting providers.
          </p>
        </section>
        <section className="lab__card">
          <h3>What is not recorded</h3>
          <p>No location tracking, no screen contents, no activity in other apps or games, and no identification of opponents. Connection status is not a prediction of matchmaking and is not used for one.</p>
        </section>
        <section className="lab__card">
          <h3>Keeping you signed in</h3>
          <p>A single secure cookie keeps your session; it is not readable by scripts and is never placed in a URL. Signing out ends the session on the server. The owner can end sessions from the dashboard.</p>
        </section>
      </div>
    </div>
  );
}

