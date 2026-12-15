"""Start the local workbench from the repository root with python -m backend."""
import uvicorn

from .server import KEY, PORT, app, initialize


def main():
    initialize()
    if KEY:
        from .speech_pose import encoder
        encoder()
    uvicorn.run(app, host="127.0.0.1", port=PORT, access_log=False)


if __name__ == "__main__":
    main()
