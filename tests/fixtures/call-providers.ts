// Stands in for src/plugins/generated-video.ts in tests: a stub provider that can be made to fail.
import type { VideoProvider } from "@lbkmail/plugin-sdk/video";

export const control = { fail: false, created: 0, cancelled: [] as string[] };

const flaky: VideoProvider = {
	provider: "flaky",
	name: "Flaky",
	env: [],
	ensureRoom: async (_host, request) => {
		if (control.fail) throw new Error("The provider is down");
		control.created += 1;
		return { providerRoomId: `room-${request.requestId}`, joinUrl: `https://video.test/${request.requestId}` };
	},
	cancelRoom: async (_host, room) => {
		control.cancelled.push(room.providerRoomId);
	},
};

export const videoProviders: VideoProvider[] = [flaky];
(globalThis as { __videoControl?: typeof control }).__videoControl = control;
