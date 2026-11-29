import { host } from "./host";
import { createSpeechPlayback } from "./speech-playback";

export const speech = createSpeechPlayback(text => host.readAloud!(text));
