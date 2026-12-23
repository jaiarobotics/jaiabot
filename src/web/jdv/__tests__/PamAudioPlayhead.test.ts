import {
    getPamAudioPlayhead,
    onPamAudioPlayhead,
    setPamAudioPlayhead,
} from "../client/src/ui/PamAudioPlayhead";

test("tells each listener where the audio is until it stops listening", () => {
    const listener = jest.fn();
    const stopListening = onPamAudioPlayhead(listener);

    setPamAudioPlayhead(5);
    stopListening();
    setPamAudioPlayhead(null);

    expect(listener.mock.calls).toEqual([[5]]);
    expect(getPamAudioPlayhead()).toBeNull();
});
