# iOS app changelog

## Unreleased
- **Settings is a short list of pages** instead of one long screen, and the rows show where things stand (quality, equalizer, cache used, sync, scrobbling). *Sync Server*, *Devices and security* (players, trusted devices, app passwords, secure sign-in) and *Scrobbling* (Last.fm and ListenBrainz) each have their own page. The device list that repeated the *Devices* tab is gone.
- **Quick Connect is at the top of Settings**, greyed out while the sync server is not connected.

## 0.2.25
- **Home: the clock and battery stay readable.** What scrolls under the status bar is now blurred.
- **AirPlay suggestions:** the app tells iOS that it plays long-form audio, so iOS can suggest a nearby AirPlay speaker you often use (it may also switch to it by itself).

## 0.2.24
- **ListenBrainz:** the account page connects your own ListenBrainz account by pasting your user token (no app key needed). Plays, also those made offline, are sent through the server next to Last.fm. Last.fm's API keys need Last.fm Pro from 1 December.
- The sync server is called **Icosahedron HUB** (it was "the web engine"), also in the "Not available" note in Settings.

A native SwiftUI app for iPhone and iPad (iOS 26.1 or later), built as an unsigned `.ipa` (sign it with SideStore, AltStore, Sideloadly or iloader: [docs/ios.md](../../docs/ios.md)). It has been part of the shared releases 0.15.3 to 0.15.9 (see the [main changelog](../../CHANGELOG.md)); from here it has its **own version, release and changelog**. What works with which server: [docs/compatibility.md](../../docs/compatibility.md).

## 0.2.23
- **"Sync server not reachable" with a long queue:** the sync server's greeting carries the queues of your players, and with a few hundred songs it passed the 1 MiB the phone accepts for one message: the connection was closed at once while the server saw the phone online. The phone now accepts up to 16 MiB.

## 0.2.22
- **Winding starts at 8 times the speed and after five seconds goes to 16 times** (it was 4 and, after two seconds, 8): holding the wheel / headset button gets through a long song faster.

## 0.2.21
- **The car's seek bar follows the winding:** while the wheel / headset button is held, the system is told the real speed (4 or 8 times) and position, so the bar on the car's screen moves with the song instead of standing still.

## 0.2.20
- **CarPlay and the lock screen show previous / next again,** not the 15 second skip buttons (they came with 0.2.18). Holding the wheel button still winds the song.

## 0.2.19
- **Winding with the steering wheel / headset button is smooth, like on a CD player:** while the button is held the song plays on fast (4 times its speed, after two seconds 8 times) instead of jumping every half second. Backwards, where the player cannot play in reverse (a stream), it goes in small quick steps.

## 0.2.18
- **Holding the next / previous button winds the song** (steering wheel, car screen, headset over Bluetooth or USB; no CarPlay needed): the song moves 10 seconds for each second the button is held. The 15 second skip buttons work too.

## 0.2.17
- **The progress bar seeks every time:** the bar is redrawn twice a second, and when that happened just as you let go, the "let go" was lost: the bar stayed at the new place while the sound played on. A place that stays still for a moment is now sought even then.
- **Seeking on the progress bar is checked:** after you let go of the bar the player is asked where it really is; if the audio did not move (the bar showed the new place, the sound played on as before), the song is loaded again at that spot. A seek that never reports back no longer freezes the clock either.

## 0.2.16
- **Downloads and Cached Songs are separate:** *Library → Downloads* shows only what you downloaded on purpose (it stays until you remove it), and the new *Library → Cached Songs* shows the songs the phone kept by itself while you listened (most recently played first, with the size, Play, Shuffle and Clear Cache). Those are temporary: the oldest go when the cache is full, so swipe a song and choose Download to keep it. The All / Downloaded switch is gone.

## 0.2.15
- **A real artist page:** the picture, the number of albums and songs, **Play**, **Shuffle** and a menu with the queue (Play Next, Add to Queue, Add to Device Queue, Add to Playlist) for **all** the artist's songs, the compilations and guest appearances too; the **biography** (a few lines, tap for more, with a Last.fm link); the **popular songs**; the **Albums**, **Singles & EPs**, **Compilations** and **Appears on** as rows of covers (newest first); and the **similar artists** that are in your library. A heart marks the artist as a favorite. The text, the popular songs and the similar artists come from what Navidrome is set up to use (Last.fm, Spotify) and are left out when it has none; "Appears on", the compilations and the songs of the whole artist come from the server's own API (as for Songs) and are left out when it cannot be reached. **All songs** opens every song of the artist in album order.

## 0.2.14
- **Back from the song's details:** in the details of the playing song (a tap on the cover opens them) a tap on the small cover at the top, or anywhere on the panel that is not a link (Artist, Album), goes back to the big cover. It was missing on the iPhone since the new layout.

## 0.2.13
- **Lyrics word by word:** when the song has karaoke lyrics on the server (Navidrome 0.63+ with a TTML or enhanced-LRC lyrics file), the sung line is drawn word by word, like on the desktop: the words already sung are white, the one being sung is in the accent colour, the rest is dim. It checks the position 10 times a second, only while the lyrics are on the screen and the sung line has timed words; every other song (and the LRCLIB lyrics, which only have lines) works as before.

## 0.2.12
- **Songs is a real page now:** a search box, quick views (**All, Recently added, Most played, Never played, Favorites, Random**), **sort** (title, artist, album, year, date added, play count, length, BPM, random; choose the same one again to flip the direction) and **filters** (favorites, never played, decades, BPM ranges such as 170–180, genres) in the bar. The rows show the artist and the album, and at the right the value you sort by. **Play** and **Shuffle** work on what the filter shows, and the count is exact. The server does the work (Navidrome's own API), a page at a time, so a library of tens of thousands of songs needs nothing stored on the phone. If the server's own API cannot be reached, Songs stays the plain list.

## 0.2.11
- **Now Playing is laid out like the Android player, and less crowded:**
  - Top: an arrow to close it (and "Playing on …" when another device plays), with AirPlay and the devices button at the right. The "1 of N" and time-left pills are gone.
  - The title big with the artist and the album under it, and the favorite heart at the right of the title; the seek bar has the time played at its left end and the time left (with a minus) at its right.
  - One row of tools: **Lyrics** (new button), the speed, the **Queue** and the **⋮ menu** (the song's menu, and the Equalizer in it).
  - Controls at the bottom: shuffle, previous, a big white play circle, next, repeat.
  - Lyrics, the queue and the song's details (tap the cover) take the cover's place, and the title, the seek bar and the controls stay.

## 0.2.10
- **The right cover, always:** when the song changed, a cover that was already loaded could stay on screen (the mini player, Now Playing) instead of the new song's cover, or the old one stayed until the new one had loaded. Fixed.

- **Lighter on the battery:**
  - While a song plays, the app reports to the sync server every 10 s on screen and every 30 s in the background (it was every 3 s, which kept the mobile radio awake); every real change is still sent at once.
  - The progress clock ticks every 5 s when the app is not on screen (twice a second on screen), and the saved queue position is written every 30 s.
  - Opening the app with a saved queue no longer downloads anything; the next song and the current one are fetched when you press play.
  - With shuffle the next song is picked once, not again at every queue change (each new pick threw away the download of the one before).
  - The audio session is taken when playback starts, not at launch, so opening the app no longer silences other apps' music.
  - Seeking in a streamed song is no longer frame-exact (a local file still is): an exact seek made the player read far ahead.
- **A steadier sync link:** one socket at a time (a retry could open a second one), messages from an old socket are ignored, a ping every minute finds a link that died in a Wi-Fi / cellular switch, no retries while the phone has no network and a reconnect at once when it is back, and the wait between retries grows up to 5 minutes.

## 0.2.9
- **Now Playing closes with a pull down every time:** a pull of about 90 pt (or a quick flick) that is mostly downward on the top bar, the cover or the title always closes it, however slow or slanted. Before, only the system's own gesture closed it, and that one needed a quick, straight pull and gave way to anything under the finger. The seek bar, the buttons and the queue / lyrics lists are left alone, so scrolling them does not close it.

## 0.2.8
- **Home:** no title, so the quick buttons and the profile picture start right at the top; the profile picture is bigger.
- **Covers stay:** a cover that was loaded is kept in memory, so the mini player's cover (and every other cover) no longer goes blank when you switch tabs or move around while music plays.

## 0.2.7
- **Profile picture:** it is now a plain round picture at the right end of the Home quick-button row, like on Android (it used to be a small picture inside a system button at the top left). Library no longer has it; tap the picture on Home for settings.
- **The mini player is our own bar,** the same on Android and iOS: cover, title and artist, play / pause and next, with a thin progress line, always above the tab bar and always the same shape. The system's player bar changed its look while scrolling and flickered; the tab bar no longer shrinks when you scroll either.

## 0.2.6

- **Home:** the big title is gone (the small one stays in the bar) and **Random mix** is a small button in a row of quick buttons, like on Android; more can be added next to it.

## 0.2.5

- **The "…" button next to Play and Shuffle is now three dots one above the other** (like on Android) and as tall as the Shuffle button.

## 0.2.4

**One menu for albums and playlists, the same as in the Android app.**

- On an album or playlist page there is a **…** button next to Play and Shuffle (it replaces the one in the top corner). The same menu opens on a long press on a card or row: **Play Next, Add to Queue, Add to Device Queue, Download, Favorite, Add to Playlist, Share**, and Show Artist or Rename / Delete where they fit.
- **Favorite** now works on albums (the same as Albums → Filter → Favorites). **Add to Playlist** adds a whole album or playlist; **Share** makes a share link for an album or playlist.
- "Keep Offline" is now **Download** everywhere, and Cached Songs is now **Downloads**.

## 0.2.3

- **Albums and playlists can be kept offline from the lists:** a long press on an album or a playlist (Home, Albums, Playlists) offers Play, Add to Queue and Keep Offline / Remove Offline. A kept album has a small download mark.
- **Kept albums and playlists show under Library → Cached Songs** (Albums and Playlists) and open without a connection, with Play, Shuffle and a remove button.

## 0.2.2

- **Fixed: the sign-in approval prompt did not show while the player (Now Playing) or a sheet was open;** it appeared only after you left it. It now comes up on top of everything.

## 0.2.1

- **The app remembers what was playing.** The queue, the track and the position are kept (a moment after every change, and every 15 seconds while playing) and put back when the app starts, paused where it was. A **"play" from the car, a headset or the lock screen** when iOS has closed the app now starts the app, signs in, puts the last queue back and plays it; before, there was nothing to play and the car turned to another music app. Clearing the queue or signing out forgets it.
- To be the app the car picks, Icosahedron has to be the last one that played: play something in it before the drive, and do not play another music app in between.

## 0.2.0

Needs [server](../server/CHANGELOG.md) 0.17.0 for secure sign-in; without it the app works as before.

- **Secure sign-in.** For a server that asks for approval of new devices (an administrator switches it on in Settings → Sync Server → Secure sign-in): signing in shows a number and waits while one of your signed-in devices approves it; no device at hand, a recovery code or an administrator's invite code works. When another device asks, this phone shows a prompt with three numbers (pick the one on the other screen) or "It was not me", and a notification if the app is still running behind another.
- **Settings → Sync Server → Secure sign-in:** turn it on or off, trusted devices (swipe to remove), app passwords, new recovery codes, invites, sign-in history.
- The app does not run in the background, so a request is seen when you open it (or at once if it is already open); a push notification when it is closed is not possible with a free Apple ID.

## 0.1.4

- **Fixed:** in Home, Playlists, See All, a tap on a playlist only flickered and did not open it.

## 0.1.3

- **Home.** Discover is now the first shelf, and Discover, Recently added and Most played each have a **See All** button that opens the whole list; a **Playlists** shelf (with See All) closes the list. **Random mix** starts playing at once instead of opening a list you had to press Play on.
- **Albums and Artists** in the Library got what a list of thousands needs: **sort** (Albums: name, album artist, date added, most played, recently played, random, release year; Artists: name, most albums, random), **filter** (Albums: favourites, genre, decade; Artists: favourites), a **grid / list** switch that is remembered, and an **A–Z strip** on the edge to jump to a letter. The shelves' See All buttons open the same screen. Sorting by rating or tags is left out: Navidrome's standard API does not give them.

## 0.1.2

Needs the [server](../server/CHANGELOG.md) 0.16.2 for the profile picture and the shared Last.fm connection.

- **Profile picture.** Choose a photo in Settings (Account); the sync server keeps it, so it is the same on every device. The round button on top of the lists shows it. Without a picture it shows the first letter of your name.
- **Last.fm: connected once for all.** If the desktop app is connected to Last.fm it shares that with the server, and the phone shows "Connected as …" without approving again. When the server has no Last.fm yet, the message now says what to do.
- **Settings in a better order.** About first, Account next, and **Sync Server** is a section of its own and shows whether it is connected.

## 0.1.1

Needs the [server](../server/CHANGELOG.md) 0.16.1 for the switch.

- **Quick Connect switch** in Settings → Sync Server for a server administrator (the code entry stays for everyone while it is on).

## 0.1.0

**The first release with the app's own version number.** It includes everything the app has done since 0.15.3. The sync features need the [server](../server/CHANGELOG.md) (update it first); without it the app plays straight from Navidrome.

### Playback
- Gapless, instant start, background audio, lock screen and Dynamic Island, 10-band equalizer, AirPlay, playback speed 0.5× to 2× with "Keep Pitch", queue with drag-to-reorder.
- **Now Playing:** blurred cover background, "1 of N" and remaining time, favorite, "…" menu, track info and synced lyrics under a cover that shrinks to the corner, quality line, landscape and iPad two-column layout.

### Library
Artists, Albums, Newest, Recently Played, Songs, Favorites, Cached Songs, Directories, Playlists, Radios, and Search. The track menu has play next, add to queue, Instant Mix, show album or artist, keep offline, favorite, rating, share, add to playlist and info. Playlists: create, rename, delete, reorder, remove tracks, save the queue as a playlist.

### Offline and data
- Background cache (the next track is fetched in full ahead of time, size set in Settings), "Keep Offline" for songs you want to keep, "Cached Songs" works without a connection.
- Separate quality for Wi-Fi and cellular (direct play, or MP3/AAC 96 to 320 kbps transcoded by Navidrome); Low Data Mode counts as cellular.
- Plays are counted after half the track (or 4 minutes), stored on disk first and sent when online; Last.fm through the server.

### Your devices
- **Devices tab:** every device of your account and what it plays; tap one to control it. **One player screen for every device:** the normal Now Playing shows and controls that device (cover, progress you can drag, queue, lyrics, shuffle, repeat); speed, AirPlay and the equalizer stay in place but inactive. A device with nothing playing says so.
- Choosing a device only controls it. **Send** moves this phone's music to that device, **Play here** brings its music here. Players are independent: music at home and in the car can play at once.
- **Add to Device Queue** in every track menu (*Play Now*, *Play Next*, *Add to Queue*).
- **Settings → Sync Server:** the name of this phone, every registered player (swipe to rename, forget the offline ones), what the phone keeps in sync (playback and remote control, equalizer, lyrics source), clear the queue or preferences the server stores, and **Quick Connect** (enter the six-digit code a TV shows to sign it in; only when the server has it on).
- The progress of another device moves on by itself and no longer jumps back at each report.

### Smaller things
- **Siri and Shortcuts** (no extension needed): play/pause, next, previous, shuffle my music, play my favorites, favorite the current song, play a search result.
- Estonian translation, accessibility labels, shared preferences with the other apps (lyrics lookup and equalizer).
- The version is shown in Settings → About.

### Notes
- Not yet: CarPlay and widgets (they need a paid developer account), crossfade.
- Install: [docs/ios.md](../../docs/ios.md). With a free Apple ID the app has to be re-signed every 7 days (SideStore does it by itself).
